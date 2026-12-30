// Rezerwacja z linku w mailu: zmiana terminu albo odwołanie.
// mountCancel(root, api, token) — `api` z js/cancel-api.js (albo atrapa w testach UI).
// Samo otwarcie linku niczego nie zmienia (skanery linków w poczcie), trzeba kliknąć przycisk.
// Język: ten, w którym gość rezerwował (reservation.lang). ?zmien w adresie = od razu wybór nowego terminu.

import { h } from './dom.js';
import {
  formatLongDate, formatPeople, formatShortDate, formatDuration, todayInWarsaw, addDays, isoWeekday, pickLang,
} from './format.js';
import { translator } from './i18n.js';
import { RESTAURANT_PHONE, RESTAURANT_PHONE_HREF } from '../config.js';

const TOKEN_RE = /^[0-9a-f]{64}$/;

const phoneLink = () => h('a', { class: 'od-phone', href: RESTAURANT_PHONE_HREF, text: RESTAURANT_PHONE });

export function mountCancel(root, api, token, { startWithChange = new URLSearchParams(location.search).has('zmien'), startWithConfirm = new URLSearchParams(location.search).has('potwierdz') } = {}) {
  let lang = pickLang(document.documentElement.lang);
  let t = translator(lang);
  let busy = false;
  let wantChange = startWithChange;
  let wantConfirm = startWithConfirm;

  function setLang(next) {
    lang = pickLang(next);
    t = translator(lang);
    document.documentElement.lang = lang;
  }

  function show(label, title, body) {
    const heading = h('h1', { class: 'od-title', tabindex: '-1', text: title });
    root.replaceChildren(h('div', { class: 'od-card' }, [
      label ? h('p', { class: 'od-label', text: label }) : null,
      heading,
      ...body,
    ]));
    heading.focus();
  }

  const details = (r) => h('div', { class: 'od-details' }, [
    h('p', { class: 'od-when', text: formatLongDate(r.date, lang) }),
    h('p', { class: 'od-hours', text: `${r.time}-${r.end_time} · ${formatPeople(r.party_size, lang)}` }),
    h('p', { class: 'od-muted', text: t('odNameOn', r.guest_name) }),
  ]);

  const bookAgain = () => h('a', { class: 'od-btn od-btn-ghost', href: '../#rezerwacja', text: t('odBookAgain') });

  function notFound() {
    show(null, t('odNotFoundTitle'), [
      h('p', { text: t('odNotFoundText') }),
      h('p', {}, [t('odQuestionsCall'), phoneLink(), '.']),
    ]);
  }

  function loadError() {
    show(null, t('odLoadErrorTitle'), [
      h('p', {}, [t('odLoadErrorText'), phoneLink(), '.']),
      h('div', { class: 'od-actions' }, h('button', { type: 'button', class: 'od-btn', text: t('retry'), onclick: load })),
    ]);
  }

  function render(r) {
    if (r.status === 'cancelled') {
      show(t('odCancelledLabel'), t('odCancelledTitle'), [
        details(r),
        h('p', { text: t('odNothingToDo') }),
        h('div', { class: 'od-actions' }, bookAgain()),
      ]);
      return;
    }
    if (r.is_past || r.status !== 'confirmed') {
      show(null, t('odPastTitle'), [
        details(r),
        h('p', {}, [t('odQuestion'), phoneLink(), '.']),
      ]);
      return;
    }
    if (wantConfirm) {
      showConfirm(r);
      return;
    }
    if (!r.cancellable) {
      show(t('odTooLateLabel'), t('odTooLateTitle'), [
        details(r),
        h('p', { text: t('odTooLateText', formatShortDate(r.deadline_date, lang), r.deadline_time) }),
        h('p', {}, [t('odTooLateCall'), phoneLink(), '.']),
      ]);
      return;
    }
    if (wantChange && r.changeable) {
      wantChange = false;
      showChange(r);
      return;
    }

    show(t('odLabel'), t('odTitle'), [
      details(r),
      h('div', { class: 'od-actions' }, [
        r.changeable ? h('button', { type: 'button', class: 'od-btn', text: t('odChange'), onclick: () => showChange(r) }) : null,
        h('button', { type: 'button', class: 'od-btn od-btn-ghost', text: t('odCancel'), onclick: () => showCancel(r) }),
      ]),
      h('p', { class: 'od-note', text: t('odDeadline', formatShortDate(r.deadline_date, lang), r.deadline_time) }),
    ]);
  }

  // ——— „Potwierdzam, będę” (z maila z przypomnieniem) ———

  function showConfirm(r) {
    const other = h('button', { type: 'button', class: 'od-btn od-btn-ghost', text: t('odConfirmOther'), onclick: () => { wantConfirm = false; render(r); } });
    if (r.attendance_confirmed) {
      show(t('odDoneLabel'), t('odConfirmedTitle'), [details(r), h('div', { class: 'od-actions' }, other)]);
      return;
    }
    const status = h('p', { class: 'od-status', role: 'alert' });
    const yes = h('button', { type: 'button', class: 'od-btn', text: t('odConfirmYes') });
    yes.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      yes.setAttribute('aria-disabled', 'true');
      yes.replaceChildren(h('span', { class: 'od-spinner', 'aria-hidden': 'true' }), t('odConfirming'));
      status.textContent = '';
      let res = null;
      try { res = await api.confirm(token); } catch (err) { console.error('Potwierdzenie', err); }
      busy = false;
      if (res?.ok) { showConfirm(res.reservation); return; }
      if (res) { wantConfirm = false; load(); return; }      // odwołana albo już po czasie: pokaż, jak jest
      yes.removeAttribute('aria-disabled');
      yes.replaceChildren(t('odConfirmYes'));
      status.replaceChildren(t('odConfirmFailed'), phoneLink(), '.');
    });
    show(t('odLabel'), t('odConfirmTitle'), [details(r), h('p', { text: t('odConfirmText') }), status, h('div', { class: 'od-actions' }, [yes, other])]);
  }

  // ——— Odwołanie ———

  function showCancel(r) {
    const status = h('p', { class: 'od-status', role: 'alert' });
    const button = h('button', { type: 'button', class: 'od-btn', text: t('odCancelYes') });
    button.addEventListener('click', () => confirmCancel(button, status));
    show(t('odCancel'), t('odCancelTitle'), [
      details(r),
      h('p', { text: t('odCancelText') }),
      status,
      h('div', { class: 'od-actions' }, [
        button,
        h('button', { type: 'button', class: 'od-btn od-btn-ghost', text: t('odKeep'), onclick: () => render(r) }),
      ]),
    ]);
  }

  async function confirmCancel(button, status) {
    if (busy) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    button.replaceChildren(h('span', { class: 'od-spinner', 'aria-hidden': 'true' }), t('odCancelling'));
    status.textContent = '';

    let res;
    try {
      res = await api.cancel(token);
    } catch (err) {
      console.error('Odwołanie', err);
      busy = false;
      button.removeAttribute('aria-disabled');
      button.replaceChildren(t('odCancelYes'));
      status.replaceChildren(t('odCancelFailed'), phoneLink(), '.');
      return;
    }
    busy = false;

    if (res?.ok) {
      show(t('odDoneLabel'), t('odDoneCancelled'), [
        details(res.reservation),
        h('p', { text: t('odThanks') }),
        h('div', { class: 'od-actions' }, bookAgain()),
      ]);
      return;
    }
    // Stan zmienił się od wczytania strony (np. minął termin albo odwołała obsługa) — pokaż aktualny.
    if (res?.error === 'not_found') notFound();
    else load();
  }

  // ——— Zmiana terminu ———

  async function showChange(r) {
    root.replaceChildren(h('p', { class: 'od-center', text: t('loading') }));
    let cfg;
    try {
      cfg = await api.config();
    } catch (err) {
      console.error('Zmiana: konfiguracja', err);
      loadError();
      return;
    }
    const { settings, hours } = cfg;
    const openDays = new Set(hours.map((x) => x.weekday));
    const closed = new Set(cfg.closed_dates ?? []);
    const today = todayInWarsaw();
    const durations = settings.durations_min;
    const s = {
      date: r.date,
      party: Math.min(r.party_size, settings.max_party),
      duration: durations.includes(r.duration_min) ? r.duration_min : settings.default_duration_min,
      time: r.time,
      seq: 0,
    };

    const dateInput = h('input', { type: 'date', class: 'od-input', id: 'od-date', min: today, max: addDays(today, settings.booking_horizon_days), value: s.date });
    const partyOut = h('output', { class: 'od-count', 'aria-live': 'polite' });
    const minus = h('button', { type: 'button', class: 'od-round', 'aria-label': t('fewer'), text: '−' });
    const plus = h('button', { type: 'button', class: 'od-round', 'aria-label': t('more'), text: '+' });
    const durBox = h('div', { class: 'od-pills' });
    const slotBox = h('div', { class: 'od-slots' });
    const status = h('p', { class: 'od-status', role: 'alert' });
    const save = h('button', { type: 'button', class: 'od-btn', text: t('odChangeSave') });

    function renderParty() {
      partyOut.textContent = String(s.party);
      minus.disabled = s.party <= 1;
      plus.disabled = s.party >= settings.max_party;
    }
    function renderDur() {
      durBox.replaceChildren(...durations.map((m) => h('button', {
        type: 'button', class: 'od-pill', 'aria-pressed': String(m === s.duration), text: formatDuration(m, lang),
        onclick: () => { s.duration = m; renderDur(); loadSlots(); },
      })));
    }
    function renderSave() {
      save.setAttribute('aria-disabled', String(!s.time || busy));
    }

    async function loadSlots() {
      const seq = ++s.seq;
      status.textContent = '';
      if (!s.date || s.date < today || !openDays.has(isoWeekday(s.date)) || closed.has(s.date)) {
        s.time = null;
        slotBox.replaceChildren(h('p', { class: 'od-muted', text: s.date ? t('odClosedDay') : t('pickTime') }));
        renderSave();
        return;
      }
      slotBox.replaceChildren(h('p', { class: 'od-muted', text: t('slotsLoading') }));
      let list;
      try {
        list = await api.slots(token, s.date, s.party, s.duration);
      } catch (err) {
        if (seq !== s.seq) return;
        console.error('Zmiana: godziny', err);
        slotBox.replaceChildren(h('p', { class: 'od-status' }, [t('slotsError'), t('orCall'), phoneLink(), '.']));
        return;
      }
      if (seq !== s.seq) return;
      if (s.time && !list.includes(s.time)) s.time = null;
      slotBox.replaceChildren(list.length === 0
        ? h('p', { class: 'od-muted' }, [h('strong', { text: t('noSlots') }), t('noSlotsHint')])
        : h('div', { class: 'od-pills od-pills-slots', role: 'group', 'aria-label': t('slotsGroup') }, list.map((time) => h('button', {
          type: 'button', class: 'od-pill', 'aria-pressed': String(time === s.time), text: time,
          onclick: (e) => {
            s.time = time;
            for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b.textContent === time));
            renderSave();
          },
        }))));
      renderSave();
    }

    minus.addEventListener('click', () => { s.party = Math.max(1, s.party - 1); renderParty(); loadSlots(); });
    plus.addEventListener('click', () => { s.party = Math.min(settings.max_party, s.party + 1); renderParty(); loadSlots(); });
    dateInput.addEventListener('change', () => { s.date = dateInput.value; loadSlots(); });

    save.addEventListener('click', async () => {
      if (busy || !s.time) return;
      busy = true;
      renderSave();
      save.replaceChildren(h('span', { class: 'od-spinner', 'aria-hidden': 'true' }), t('odChangeSaving'));
      const res = await api.change({ token, date: s.date, time: s.time, party: s.party, duration: s.duration });
      busy = false;
      save.replaceChildren(t('odChangeSave'));
      renderSave();
      if (res?.ok) {
        show(t('odDoneLabel'), t('odChangedTitle'), [
          details(res.reservation),
          h('p', { text: t('odChangedMail', res.email === 'sent') }),
          h('div', { class: 'od-actions' }, h('button', { type: 'button', class: 'od-btn od-btn-ghost', text: t('odChangeBack'), onclick: load })),
        ]);
        return;
      }
      if (res?.error === 'unchanged') { status.textContent = t('odChangeUnchanged'); return; }
      if (res?.error === 'slot_taken' || res?.error === 'unavailable') { status.textContent = t('errSlotTaken'); loadSlots(); return; }
      if (res?.error === 'too_many_changes') { status.replaceChildren(t('odChangeLimit'), phoneLink(), '.'); return; }
      if (res?.error === 'too_late' || res?.error === 'not_found') { load(); return; }
      if (res?.error === 'network') { status.textContent = t('errNetwork'); return; }
      status.replaceChildren(t('odChangeFailed'), phoneLink(), '.');
    });

    show(t('odChange'), t('odChangeTitle'), [
      details(r),
      h('div', { class: 'od-field' }, [h('label', { class: 'od-label', for: 'od-date', text: t('odChangeDate') }), dateInput]),
      h('div', { class: 'od-field' }, [h('p', { class: 'od-label', text: t('guests') }), h('div', { class: 'od-stepper' }, [minus, partyOut, plus])]),
      h('div', { class: 'od-field' }, [h('p', { class: 'od-label', text: t('duration') }), durBox]),
      h('div', { class: 'od-field' }, [h('p', { class: 'od-label', text: t('time') }), slotBox]),
      status,
      h('div', { class: 'od-actions' }, [
        save,
        h('button', { type: 'button', class: 'od-btn od-btn-ghost', text: t('odChangeBack'), onclick: () => render(r) }),
      ]),
      h('p', { class: 'od-note', text: t('odDeadline', formatShortDate(r.deadline_date, lang), r.deadline_time) }),
    ]);
    renderParty();
    renderDur();
    renderSave();
    loadSlots();
  }

  async function load() {
    if (!TOKEN_RE.test(token)) {
      notFound();
      return;
    }
    root.replaceChildren(h('p', { class: 'od-center', text: t('odLoading') }));
    let res;
    try {
      res = await api.lookup(token);
    } catch (err) {
      console.error('Rezerwacja: wczytanie', err);
      loadError();
      return;
    }
    if (!res?.ok) { notFound(); return; }
    setLang(res.reservation.lang);
    render(res.reservation);
  }

  load();
}
