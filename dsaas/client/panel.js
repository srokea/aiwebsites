// DSaaS. Panel recepcji: logowanie, Prośby o termin (Nowe / Oddzwonione / Umówione / Zakończone)
// i Pacjenci (wyszukiwarka, wycofanie zgód, usunięcie). Bez notatek i bez edycji danych pacjenta.
// mountPanel(root, api): `api` z panel-api.js (albo atrapa w testach). Tylko po polsku.
// Ten plik nie importuje ../config.js (testowalny w Node).

import { h } from '../../rsaas/client/dom.js';
import { todayInWarsaw, formatShortDate, TIMEZONE } from '../../rsaas/client/format.js';
import { kindLabel, STATUS_LABELS, DAYS, TIMES_OF_DAY } from './options.js';

const HIGHLIGHT_MS = 8000;
const TICK_MS = 60000;
const HOUR_MS = 3600000;
const DURATIONS = [15, 30, 45, 60, 90, 120];
const TABS = [['prosby', 'Prośby'], ['pacjenci', 'Pacjenci']];
const PILLS = [
  ['nowe', 'Nowe', ['nowa']],
  ['oddzwonione', 'Oddzwonione', ['oddzwoniono']],
  ['umowione', 'Umówione', ['umowiona']],
  ['zakonczone', 'Zakończone', ['odbyta', 'nieumowiona']],
];

const createdFmt = new Intl.DateTimeFormat('pl-PL', {
  timeZone: TIMEZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const dayFmt = new Intl.DateTimeFormat('pl-PL', { timeZone: TIMEZONE, day: 'numeric', month: 'numeric', year: 'numeric' });

const prettyPhone = (p) => (p ?? '').replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
const hashParams = () => new URLSearchParams(location.hash.slice(1));

// ——— Reguły przejść (czyste, testowane w Node) ———

/**
 * Akcje dostępne dla prośby w jej statusie (lustro reguł z `staff_set_request_status` i `staff_schedule_request`).
 * Zwraca [{ key, label, type: 'status' | 'schedule' | 'resend' | 'delete', to?, disabled?, reason? }].
 * „Odbyta” jest zablokowana do godziny przed terminem; cofnięcie odbytej, gdy poszła prośba o opinię.
 * `now`: Date albo liczba (ms).
 */
export function requestActions(request, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const status = request?.status;
  const actions = [];
  const toStatus = (key, label, to, extra = {}) => actions.push({ key, label, type: 'status', to, ...extra });

  if (status === 'nowa') {
    toStatus('callback', 'Oddzwoniono', 'oddzwoniono');
    actions.push({ key: 'schedule', label: 'Umów', type: 'schedule' });
    toStatus('not_scheduled', 'Nie umówiono', 'nieumowiona');
  } else if (status === 'oddzwoniono') {
    actions.push({ key: 'schedule', label: 'Umów', type: 'schedule' });
    toStatus('not_scheduled', 'Nie umówiono', 'nieumowiona');
    toStatus('reopen', 'Wróć do nowych', 'nowa');
  } else if (status === 'umowiona') {
    const startsAt = Date.parse(request?.appointment?.starts_at ?? '');
    const early = !Number.isFinite(startsAt) || startsAt > nowMs + HOUR_MS;
    toStatus('done', 'Odbyta', 'odbyta', early ? { disabled: true, reason: 'Można oznaczyć od godziny przed terminem.' } : {});
    actions.push({ key: 'reschedule', label: 'Zmień termin', type: 'schedule' });
    if (request?.email) actions.push({ key: 'resend', label: 'Wyślij potwierdzenie ponownie', type: 'resend' });
    toStatus('not_scheduled', 'Nie umówiono', 'nieumowiona');
  } else if (status === 'odbyta') {
    const locked = Boolean(request?.review_sent_at);
    toStatus('undo_done', 'Cofnij do umówionej', 'umowiona', locked ? { disabled: true, reason: 'Prośba o opinię już poszła.' } : {});
  } else if (status === 'nieumowiona') {
    actions.push({ key: 'schedule', label: 'Umów', type: 'schedule' });
    toStatus('reopen', 'Wróć do nowych', 'nowa');
  }
  actions.push({ key: 'delete', label: 'Usuń', type: 'delete' });
  return actions;
}

// ——— Pomocnicze ———

function authErrorMessage(err) {
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('invalid login')) return 'Nieprawidłowy e-mail lub hasło.';
  if (msg.includes('email not confirmed')) return 'Ten adres e-mail nie został jeszcze potwierdzony.';
  if (msg.includes('rate limit') || err?.status === 429) return 'Za dużo prób. Proszę odczekać chwilę i spróbować ponownie.';
  if (msg.includes('password') && msg.includes('characters')) return 'Hasło jest za krótkie.';
  if (msg.includes('fetch') || msg.includes('network')) return 'Brak połączenia. Proszę sprawdzić internet.';
  return 'Coś poszło nie tak. Proszę spróbować ponownie.';
}

const fmtStamp = (iso) => (iso ? createdFmt.format(new Date(iso)) : '');
const fmtDay = (iso) => (iso ? dayFmt.format(new Date(iso)) : '');

function whenText(r) {
  const days = (r.days ?? []).map((d) => (Object.hasOwn(DAYS, d) ? DAYS[d] : null)).filter(Boolean);
  const time = Object.hasOwn(TIMES_OF_DAY, r.time_of_day) ? TIMES_OF_DAY[r.time_of_day] : '';
  return `${days.length ? days.join(', ') : 'dowolny dzień'}${time ? ` · ${time.toLowerCase()}` : ''}`;
}

export function mountPanel(root, api) {
  let view = null;          // 'login' | 'reset' | 'recovery' | 'checking' | 'forbidden' | 'message' | 'app'
  let stops = [];
  let recoveryMode = false;
  let routeSeq = 0;

  function stopView() {
    for (const stop of stops) stop?.();
    stops = [];
  }
  const render = (node) => root.replaceChildren(node);

  // ——— Autoryzacja ———

  async function route(session) {
    if (recoveryMode) return;
    if (!session) {
      routeSeq++;
      stopView();
      if (view !== 'login') showLogin();
      return;
    }
    if (view === 'app' || view === 'checking') return;

    view = 'checking';
    const seq = routeSeq;
    render(h('p', { class: 'pn-center', text: 'Sprawdzam uprawnienia…' }));
    let staff = false;
    let config = null;
    try {
      staff = await api.isStaff();
      if (staff) config = await api.config();
    } catch (err) {
      if (seq !== routeSeq) return;
      console.error('Panel: uprawnienia / konfiguracja', err);
      showMessage('Nie udało się sprawdzić uprawnień. Proszę odświeżyć stronę.');
      return;
    }
    if (seq !== routeSeq) return;
    if (!staff) {
      view = 'forbidden';
      render(h('div', { class: 'pn-box' }, [
        h('h1', { class: 'pn-title', text: 'Brak dostępu' }),
        h('p', { text: 'To konto nie ma dostępu do panelu gabinetu.' }),
        h('button', { type: 'button', class: 'pn-btn', text: 'Wyloguj', onclick: () => api.signOut() }),
      ]));
      return;
    }
    showApp(config);
  }

  function showMessage(text) {
    view = 'message';
    render(h('div', { class: 'pn-box' }, h('p', { role: 'alert', text })));
  }

  function field(label, attrs) {
    const input = h('input', { class: 'pn-input', ...attrs });
    return { input, node: h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), input]) };
  }

  function showLogin({ notice } = {}) {
    stopView();
    view = 'login';
    const email = field('E-mail', { type: 'email', name: 'email', autocomplete: 'username', required: true });
    const password = field('Hasło', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: notice ?? '' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zaloguj' });

    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Panel gabinetu' }),
      email.node, password.node, submit, status,
      h('button', { type: 'button', class: 'pn-link', text: 'Nie pamiętam hasła', onclick: () => showReset(email.input.value) }),
    ]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!email.input.value.trim() || !password.input.value) {
        status.textContent = 'Proszę wpisać e-mail i hasło.';
        return;
      }
      submit.disabled = true;
      status.textContent = 'Logowanie…';
      try {
        await api.signIn(email.input.value.trim(), password.input.value);
        status.textContent = '';
        // dalej prowadzi onAuthChange → route()
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
        password.input.select();
      }
    });

    render(form);
    email.input.focus();
  }

  function showReset(prefill) {
    view = 'reset';
    const email = field('E-mail konta', { type: 'email', autocomplete: 'username', value: prefill || '' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Wyślij link do zmiany hasła' });
    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Zmiana hasła' }),
      h('p', { text: 'Link zostanie wysłany na adres przypisany do konta.' }),
      email.node, submit, status,
      h('button', { type: 'button', class: 'pn-link', text: 'Wróć do logowania', onclick: () => showLogin() }),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!email.input.value.trim()) { status.textContent = 'Proszę wpisać e-mail.'; return; }
      submit.disabled = true;
      try {
        await api.sendPasswordReset(email.input.value.trim());
        status.textContent = 'Jeśli to konto istnieje, link jest już w drodze. Proszę sprawdzić skrzynkę (także spam).';
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
      }
    });
    render(form);
    email.input.focus();
  }

  function showRecovery() {
    stopView();
    recoveryMode = true;
    view = 'recovery';
    const pass = field('Nowe hasło (min. 12 znaków)', { type: 'password', autocomplete: 'new-password', minlength: '12' });
    const again = field('Powtórzenie hasła', { type: 'password', autocomplete: 'new-password' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Ustaw nowe hasło' });
    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Nowe hasło' }), pass.node, again.node, submit, status,
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (pass.input.value.length < 12) { status.textContent = 'Hasło musi mieć co najmniej 12 znaków.'; return; }
      if (pass.input.value !== again.input.value) { status.textContent = 'Hasła się różnią.'; return; }
      submit.disabled = true;
      try {
        await api.updatePassword(pass.input.value);
        recoveryMode = false;
        history.replaceState(null, '', location.pathname);
        view = null;
        route(await api.getSession());
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
      }
    });
    render(form);
    pass.input.focus();
  }

  // ——— Aplikacja ———

  function showApp(config) {
    stopView();
    view = 'app';
    const liveDot = h('span', { class: 'pn-live', role: 'status' });
    const newCount = h('span', { class: 'pn-tab-count', hidden: true });
    const tabBar = h('nav', { class: 'pn-tabs', 'aria-label': 'Sekcje panelu' });
    const body = h('div', { class: 'pn-body' });
    let current = null;
    let viewStops = [];

    const layout = h('div', { class: 'pn-day' }, [
      h('header', { class: 'pn-bar' }, [
        h('span', { class: 'pn-brand', text: config?.clinic?.name ?? 'Panel gabinetu' }),
        liveDot,
        h('button', { type: 'button', class: 'pn-link', text: 'Wyloguj', onclick: () => api.signOut() }),
      ]),
      tabBar,
      body,
    ]);

    const setHash = (params) => history.replaceState(null, '', `${location.pathname}${location.search}#${new URLSearchParams(params)}`);

    function open(tab) {
      for (const stop of viewStops) stop?.();
      viewStops = [];
      current = tab;
      tabBar.replaceChildren(...TABS.map(([id, label]) => h('a', {
        href: `#widok=${id}`, class: 'pn-tab', 'aria-current': id === tab ? 'page' : null,
        onclick: (e) => { e.preventDefault(); open(id); },
      }, [label, id === 'prosby' ? newCount : null])));
      const ctx = { body, config, setHash, onStop: (fn) => viewStops.push(fn), setNewCount };
      if (tab === 'pacjenci') patientsView(ctx);
      else requestsView(ctx);
    }

    function setNewCount(n) {
      newCount.textContent = n ? String(n) : '';
      newCount.hidden = !n;
    }

    render(layout);
    const start = hashParams().get('widok');
    open(TABS.some(([id]) => id === start) ? start : 'prosby');

    stops.push(
      () => { for (const stop of viewStops) stop?.(); },
      api.onRequestsChange(
        () => current === 'prosby' && body.dispatchEvent(new CustomEvent('pn-refresh')),
        (live) => {
          liveDot.textContent = live ? 'Na żywo' : 'Bez podglądu na żywo';
          liveDot.classList.toggle('is-off', !live);
        },
      ),
    );
  }

  // ——— Prośby ———

  function requestsView({ body, config, setHash, onStop, setNewCount }) {
    setHash({ widok: 'prosby' });
    const locations = config?.locations ?? [];
    const defaultDuration = Number(config?.settings?.visit_duration_min) || 30;

    let rows = [];
    let pill = 'nowe';
    let knownIds = null;                 // null = pierwsze wczytanie, bez podświetlania
    const fresh = new Map();             // id → timeout podświetlenia
    const notes = new Map();             // id → komunikat przy wierszu
    let draft = null;                    // { id, date, time, location, duration } otwartego formularza terminu
    let busyId = null;
    let loadSeq = 0;

    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const pills = h('div', { class: 'pn-pills', role: 'group', 'aria-label': 'Filtr próśb' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Prośby o termin' });
    // Pasek po umówieniu: prośba znika z „Nowe”, więc potwierdzenie musi być widoczne tutaj, nie przy wierszu.
    const flash = h('div', { class: 'pn-flash', role: 'status', 'aria-live': 'polite', hidden: true });
    function showFlash(text, toPill) {
      flash.hidden = false;
      flash.replaceChildren(
        h('p', { class: 'pn-flash-text', text }),
        toPill && toPill !== pill
          ? h('button', { type: 'button', class: 'pn-link', text: 'Pokaż w „Umówione”', onclick: () => { pill = toPill; flash.hidden = true; renderPills(); renderList(); } })
          : null,
        h('button', { type: 'button', class: 'pn-link', 'aria-label': 'Zamknij', text: 'Zamknij', onclick: () => { flash.hidden = true; } }),
      );
      flash.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Prośby o termin' }),
      pills, flash, status, list,
    );

    const onRefresh = () => load();
    body.addEventListener('pn-refresh', onRefresh);
    onStop(() => body.removeEventListener('pn-refresh', onRefresh));
    // „Odbyta” odblokowuje się z upływem czasu, więc co minutę rysujemy listę od nowa.
    const tick = setInterval(() => renderList(), TICK_MS);
    onStop(() => clearInterval(tick));
    onStop(() => { for (const t of fresh.values()) clearTimeout(t); });

    function renderPills() {
      pills.replaceChildren(...PILLS.map(([id, label, statuses]) => {
        const count = id === 'nowe' ? rows.filter((r) => statuses.includes(r.status)).length : null;
        return h('button', {
          type: 'button', class: `pn-pill${pill === id ? ' is-active' : ''}`, 'aria-pressed': String(pill === id),
          onclick: () => { pill = id; renderPills(); renderList(); },
        }, [label, count ? h('span', { class: 'pn-tab-count', text: String(count) }) : null]);
      }));
    }

    async function load() {
      const seq = ++loadSeq;
      if (knownIds === null) status.textContent = 'Wczytywanie…';
      let data;
      try {
        data = await api.requests();
      } catch (err) {
        if (seq !== loadSeq) return;
        console.error('Panel: staff_requests', err);
        status.textContent = err?.code === '42501'
          ? 'To konto straciło dostęp do panelu.'
          : 'Nie udało się wczytać próśb. Proszę sprawdzić połączenie i odświeżyć stronę.';
        return;
      }
      if (seq !== loadSeq) return;
      if (knownIds !== null) {
        for (const r of data) {
          if (!knownIds.has(r.id) && !fresh.has(r.id)) {
            fresh.set(r.id, setTimeout(() => { fresh.delete(r.id); renderList(); }, HIGHLIGHT_MS));
          }
        }
      }
      knownIds = new Set(data.map((r) => r.id));
      rows = data;
      status.textContent = '';
      setNewCount(rows.filter((r) => r.status === 'nowa').length);
      renderPills();
      renderList();
    }

    function renderList() {
      const now = Date.now();
      const statuses = PILLS.find(([id]) => id === pill)[2];
      const shown = rows.filter((r) => statuses.includes(r.status));
      list.replaceChildren(...shown.map((r) => renderRow(r, now)));
      if (knownIds !== null && !status.textContent) {
        status.textContent = shown.length ? '' : 'Brak próśb w tej zakładce.';
      }
    }

    function badge(text, muted = false) {
      return h('span', { class: `pn-badge${muted ? ' pn-badge-muted' : ''}`, text });
    }

    function renderRow(r, now) {
      const a = r.appointment;
      const consents = [];
      if (r.recall_consent) consents.push(badge('zgoda: przegląd', true));
      if (r.review_consent) consents.push(badge('zgoda: opinia', true));
      const actions = requestActions(r, now);

      return h('li', { class: `pn-row${fresh.has(r.id) ? ' is-fresh' : ''}${r.status === 'nieumowiona' ? ' is-cancelled' : ''}`, 'data-id': r.id }, [
        h('div', { class: 'pn-when' }, [
          badge(STATUS_LABELS[r.status] ?? r.status, r.status !== 'nowa'),
          a ? h('span', { class: 'pn-time', text: `${formatShortDate(a.date)}, ${a.time}–${a.end_time}` }) : null,
          a?.location?.name ? h('span', { class: 'pn-meta', text: a.location.name }) : null,
        ]),
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name', text: r.name }),
          h('p', { class: 'pn-contact' }, [
            h('a', { class: 'pn-phone', href: `tel:${r.phone}`, text: prettyPhone(r.phone) }),
            r.email ? h('a', { class: 'pn-mail', href: `mailto:${r.email}`, text: r.email }) : null,
          ]),
          h('p', { class: 'pn-meta', text: [r.location?.name, kindLabel(r.kind)].filter(Boolean).join(' · ') }),
          h('p', { class: 'pn-meta', text: whenText(r) }),
          consents.length ? h('p', { class: 'pn-badges' }, consents) : null,
          h('p', { class: 'pn-created', text: `wysłane ${fmtStamp(r.created_at)}` }),
        ]),
        h('div', { class: 'pn-row-actions' }, actions.map((act) => h('button', {
          type: 'button',
          class: `pn-btn${act.key === 'schedule' || act.key === 'reschedule' ? ' pn-btn-primary' : ''}${act.type === 'delete' ? ' pn-btn-danger' : ''}`,
          text: act.label,
          disabled: act.disabled || busyId === r.id,
          title: act.reason ?? null,
          onclick: () => act.type === 'schedule' ? openForm(r) : act.type === 'delete' ? removeRequest(r) : act.type === 'resend' ? resendConfirmation(r) : changeStatus(r, act),
        }))),
        draft?.id === r.id ? scheduleForm(r) : null,
        notes.has(r.id) ? h('p', { class: 'pn-status', role: 'status', text: notes.get(r.id) }) : null,
      ]);
    }

    // ——— Akcje ———

    async function changeStatus(r, act) {
      busyId = r.id;
      notes.delete(r.id);
      renderList();
      try {
        const res = await api.setStatus(r.id, act.to);
        if (res?.ok === false) notes.set(r.id, 'Ta zmiana nie jest teraz możliwa. Lista została odświeżona.');
      } catch (err) {
        console.error('Panel: zmiana statusu', err);
        notes.set(r.id, 'Nie udało się zmienić statusu. Proszę spróbować ponownie.');
      }
      busyId = null;
      await load();
    }

    // Nowy token po stronie bazy, potem ten sam mail z potwierdzeniem co po umówieniu.
    async function resendConfirmation(r) {
      busyId = r.id;
      notes.delete(r.id);
      renderList();
      try {
        const res = await api.resendConfirmation(r.id);
        if (!res?.ok || !res.confirm_token) {
          notes.set(r.id, 'Nie można teraz wysłać potwierdzenia. Lista została odświeżona.');
        } else {
          const sent = await api.sendConfirmation(res.confirm_token);
          notes.set(r.id, sent?.ok && sent.email === 'sent' ? 'Potwierdzenie wysłane ponownie.'
            : sent?.ok && sent.email === 'skipped' ? 'Potwierdzenie nie zostało wysłane (adres testowy).'
              : 'Potwierdzenie nie wyszło, proszę zadzwonić do pacjenta albo spróbować jeszcze raz.');
        }
      } catch (err) {
        console.error('Panel: ponowne potwierdzenie', err);
        notes.set(r.id, 'Nie udało się wysłać potwierdzenia. Proszę spróbować ponownie.');
      }
      busyId = null;
      await load();
    }

    async function removeRequest(r) {
      if (!window.confirm(`Usunąć prośbę: ${r.name}, ${prettyPhone(r.phone)}?\n\nProśba zniknie z systemu. Tej operacji nie można cofnąć.`)) return;
      busyId = r.id;
      renderList();
      try {
        await api.deleteRequest(r.id);
        if (draft?.id === r.id) draft = null;
        notes.delete(r.id);
      } catch (err) {
        console.error('Panel: usuwanie prośby', err);
        notes.set(r.id, 'Nie udało się usunąć prośby.');
      }
      busyId = null;
      await load();
    }

    function openForm(r) {
      if (draft?.id === r.id) { draft = null; renderList(); return; }
      draft = {
        id: r.id,
        date: r.appointment?.date ?? '',
        time: r.appointment?.time ?? '',
        location: r.appointment?.location?.code ?? r.location?.code ?? '',
        duration: r.appointment?.duration ?? defaultDuration,
      };
      notes.delete(r.id);
      renderList();
      list.querySelector(`[data-id="${CSS.escape(r.id)}"] .pn-form input`)?.focus();
    }

    function scheduleForm(r) {
      const date = h('input', { class: 'pn-input', id: 'pn-date', type: 'date', min: todayInWarsaw(), value: draft.date });
      const time = h('input', { class: 'pn-input', id: 'pn-time', type: 'time', step: '300', value: draft.time });
      const place = h('select', { class: 'pn-input', id: 'pn-place' }, locations.map((l) => h('option', { value: l.code, selected: l.code === draft.location, text: l.name })));
      const dur = h('select', { class: 'pn-input', id: 'pn-dur' }, DURATIONS.map((m) => h('option', { value: m, selected: m === Number(draft.duration), text: `${m} min` })));
      const msg = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
      const save = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zapisz termin' });
      const sync = () => { draft = { id: r.id, date: date.value, time: time.value, location: place.value, duration: Number(dur.value) }; };
      for (const el of [date, time, place, dur]) el.addEventListener('input', sync);

      const form = h('form', { class: 'pn-form', novalidate: true }, [
        h('h2', { class: 'pn-form-title', text: r.status === 'umowiona' ? 'Zmiana terminu' : 'Umówienie wizyty' }),
        h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Data' }), date]),
        h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Godzina' }), time]),
        h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Lokalizacja' }), place]),
        h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Czas wizyty' }), dur]),
        h('div', { class: 'pn-actions' }, [
          save,
          h('button', { type: 'button', class: 'pn-link', text: 'Anuluj', onclick: () => { draft = null; renderList(); } }),
        ]),
        msg,
      ]);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        sync();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || !/^\d{2}:\d{2}$/.test(draft.time)) {
          msg.textContent = 'Proszę podać datę i godzinę.';
          return;
        }
        save.disabled = true;
        msg.textContent = 'Zapisywanie…';
        let res;
        try {
          res = await api.schedule(r.id, { date: draft.date, time: draft.time, location: draft.location, duration: draft.duration });
        } catch (err) {
          console.error('Panel: umawianie', err);
          msg.textContent = 'Nie udało się zapisać terminu. Proszę spróbować ponownie.';
          save.disabled = false;
          return;
        }
        if (!res?.ok) {
          msg.textContent = 'Termin nie został zapisany. Proszę sprawdzić datę (nie z przeszłości), godzinę i lokalizację.';
          save.disabled = false;
          return;
        }
        const draft0 = draft;
        draft = null;
        let note;
        if (res.confirm_token) {
          const sent = await api.sendConfirmation(res.confirm_token);
          note = sent?.ok && sent.email === 'sent' ? 'Termin zapisany. Potwierdzenie wysłane.'
            : sent?.ok && sent.email === 'skipped' ? 'Termin zapisany. Potwierdzenie nie zostało wysłane (adres testowy).'
              : 'Termin zapisany. Potwierdzenie nie wyszło, proszę zadzwonić do pacjenta.';
        } else {
          note = 'Termin zapisany. Brak adresu e-mail, potwierdzenia nie wysłano.';
        }
        notes.set(r.id, note);
        const when = `${draft0.date.split('-').reverse().join('.')}, ${draft0.time}`;
        showFlash(`${note} ${r.name}: ${when}.`, 'umowione');
        await load();
      });
      return form;
    }

    load();
  }

  // ——— Pacjenci ———

  function patientsView({ body, setHash }) {
    setHash({ widok: 'pacjenci' });
    const search = h('input', { type: 'search', class: 'pn-input', placeholder: 'Imię albo fragment numeru', 'aria-label': 'Szukaj pacjenta', autocomplete: 'off' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Pacjenci' });
    let timer = null;
    let seq = 0;

    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Pacjenci' }),
      h('p', { class: 'pn-hint', text: 'Pacjent pojawia się tutaj dopiero po umówieniu wizyty. Zapisane są tylko dane kontaktowe, zgody i data ostatniej wizyty. Dokumentacja leczenia jest w programie gabinetu.' }),
      search, status, list,
    );

    async function find() {
      const s = ++seq;
      status.textContent = 'Szukanie…';
      let data;
      try {
        data = await api.patients(search.value.trim());
      } catch (err) {
        if (s !== seq) return;
        console.error('Panel: pacjenci', err);
        status.textContent = 'Nie udało się wczytać pacjentów.';
        return;
      }
      if (s !== seq) return;
      status.textContent = data.length ? '' : 'Nie znaleziono pacjentów.';
      list.replaceChildren(...data.map(renderPatient));
    }

    function consentLine(p) {
      const parts = [];
      if (p.recall_consent_at) parts.push(`przypomnienie o przeglądzie od ${fmtDay(p.recall_consent_at)}`);
      if (p.review_consent_at) parts.push(`prośba o opinię od ${fmtDay(p.review_consent_at)}`);
      if (parts.length) return `Zgody: ${parts.join(', ')}.`;
      if (p.consent_withdrawn_at) return `Zgody wycofane ${fmtDay(p.consent_withdrawn_at)}.`;
      return 'Brak zgód.';
    }

    function renderPatient(p) {
      const note = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
      const place = p.last_location_name ?? p.last_location?.name ?? (typeof p.last_location === 'string' ? p.last_location : '');
      const hasConsent = Boolean(p.recall_consent_at || p.review_consent_at);
      return h('li', { class: 'pn-row' }, [
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name', text: p.name }),
          h('p', { class: 'pn-contact' }, [
            h('a', { class: 'pn-phone', href: `tel:${p.phone}`, text: prettyPhone(p.phone) }),
            p.email ? h('a', { class: 'pn-mail', href: `mailto:${p.email}`, text: p.email }) : null,
          ]),
          h('p', { class: 'pn-meta', text: p.last_visit_at ? `Ostatnia wizyta: ${fmtDay(p.last_visit_at)}${place ? `, ${place}` : ''}` : 'Brak odbytej wizyty.' }),
          h('p', { class: 'pn-meta', text: consentLine(p) }),
        ]),
        h('div', { class: 'pn-row-actions' }, [
          hasConsent ? h('button', {
            type: 'button', class: 'pn-btn', text: 'Wycofaj zgody',
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try { await api.withdrawConsent(p.id); await find(); } catch (err) {
                console.error('Panel: wycofanie zgód', err);
                note.textContent = 'Nie udało się wycofać zgód.';
                btn.disabled = false;
              }
            },
          }) : null,
          h('button', {
            type: 'button', class: 'pn-btn pn-btn-danger', text: 'Usuń pacjenta',
            onclick: async (e) => {
              if (!window.confirm(`Usunąć: ${p.name}, ${prettyPhone(p.phone)}?\n\nUsuwa dane tej osoby i jej prośby z systemu. Dokumentacja w programie gabinetu zostaje bez zmian.`)) return;
              const btn = e.currentTarget;
              btn.disabled = true;
              try { await api.deletePatient(p.id); await find(); } catch (err) {
                console.error('Panel: usuwanie pacjenta', err);
                note.textContent = 'Nie udało się usunąć pacjenta.';
                btn.disabled = false;
              }
            },
          }),
        ]),
        note,
      ]);
    }

    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 250); });
    find();
  }

  // ——— Start ———

  if (location.hash.includes('type=recovery')) recoveryMode = true;

  api.onAuthChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { showRecovery(); return; }
    if (event === 'SIGNED_OUT') { recoveryMode = false; view = null; route(null); return; }
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') route(session);
  });

  render(h('p', { class: 'pn-center', text: 'Wczytywanie…' }));
  view = 'loading';
  api.getSession().then((session) => { if (!recoveryMode) route(session); });
}
