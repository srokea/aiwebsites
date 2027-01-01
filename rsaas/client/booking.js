// Widget rezerwacji stolika — strona gościa.
// Układ wg UI.png: kalendarz | liczba gości, czas przy stoliku, godzina | dane kontaktowe.
//
// mountBooking(root, api, { lang, privacyUrl }) — `api` z js/booking-api.js (albo atrapa w testach UI).
// Zwraca { openInquiry(kind) } — formularz zapytania o grupę / lokal na wyłączność (inquiry.js).
// Źródłem prawdy o wolnych godzinach jest baza; ten plik tylko je pokazuje i zbiera dane.

import {
  todayInWarsaw, addDays, isoWeekday, parseDate, pickLang, WEEKDAYS,
  formatShortDate, formatLongDate, formatMonth, formatPeople, formatDuration,
} from './format.js';
import { normalizePhone } from './phone.js';
import { normalizeEmail } from './email.js';
import { createAttempt } from './attempt.js';
import { h } from './dom.js';
import { translator } from './i18n.js';
import { mountInquiry } from './inquiry.js';
import { RESTAURANT_PHONE, RESTAURANT_PHONE_HREF } from '../config.js';

const AUTO_ADVANCE_DAYS = 7;
const attempt = createAttempt();
const REF_RE = /^[a-z0-9_-]{1,30}$/;

const phoneLink = () => h('a', { href: RESTAURANT_PHONE_HREF, text: RESTAURANT_PHONE });

const escapeHtml = (s) => String(s)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function addMinutesToTime(time, minutes) {
  const [hh, mm] = time.split(':').map(Number);
  const total = (hh * 60 + mm + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function monthIndex(iso) {
  const d = parseDate(iso);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

/** Skąd przyszedł gość: ?ref=google albo ?utm_source=instagram w linku (Google Maps, Instagram). */
export function readRef(search = location.search) {
  const p = new URLSearchParams(search);
  const ref = (p.get('ref') || p.get('utm_source') || '').toLowerCase().trim();
  return REF_RE.test(ref) ? ref : null;
}

// Źródło z linku zapamiętane na czas wizyty (karta przeglądarki): przełączenie języka
// albo powrót na stronę bez ?ref nie gubi „z Google”. Zamknięcie karty = zapomniane.
const REF_KEY = 'rsaas-ref';
function sessionRef() {
  const fromUrl = readRef();
  try {
    if (fromUrl) sessionStorage.setItem(REF_KEY, fromUrl);
    const saved = fromUrl ?? sessionStorage.getItem(REF_KEY);
    return saved && REF_RE.test(saved) ? saved : null;
  } catch {
    return fromUrl;   // prywatny tryb / zablokowany storage
  }
}

function shell(t, lang, privacyUrl) {
  const e = escapeHtml;
  return `
<div class="bk-card" data-card>
  <div class="bk-top">
    <div class="bk-cal">
      <div class="bk-cal-head">
        <h3 class="bk-month" data-month aria-live="polite"></h3>
        <div class="bk-nav">
          <button type="button" class="bk-round" data-prev aria-label="${e(t('prevMonth'))}">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>
          </button>
          <button type="button" class="bk-round" data-next aria-label="${e(t('nextMonth'))}">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          </button>
        </div>
      </div>
      <div class="bk-weekdays" aria-hidden="true">${WEEKDAYS[lang].map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="bk-days" data-days role="group" aria-label="${e(t('daysGroup'))}"></div>
      <div class="bk-summary">
        <p class="bk-summary-main" data-summary></p>
        <p class="bk-summary-hint" data-summary-hint></p>
      </div>
    </div>

    <div class="bk-params">
      <fieldset>
        <legend class="bk-label">${e(t('guests'))}</legend>
        <div class="bk-stepper">
          <button type="button" class="bk-round" data-minus aria-label="${e(t('fewer'))}">&minus;</button>
          <output class="bk-count" data-party aria-live="polite"></output>
          <button type="button" class="bk-round" data-plus aria-label="${e(t('more'))}">+</button>
        </div>
        <p class="bk-note" data-party-note hidden></p>
      </fieldset>

      <fieldset>
        <legend class="bk-label">${e(t('duration'))}</legend>
        <div class="bk-pills bk-pills-durations" data-durations></div>
      </fieldset>

      <fieldset>
        <legend class="bk-label">${e(t('time'))}</legend>
        <div data-slots></div>
      </fieldset>
    </div>
  </div>

  <form class="bk-form" data-form novalidate>
    <fieldset>
      <legend class="bk-label">${e(t('contact'))}</legend>
      <div class="bk-fields">
        <div>
          <label class="bk-sr" for="bk-name">${e(t('name'))}</label>
          <input class="bk-input" id="bk-name" name="name" type="text" autocomplete="given-name" maxlength="80" placeholder="${e(t('name'))}" required>
          <p class="bk-hint is-alert" data-error="name" hidden>${e(t('nameError'))}</p>
        </div>
        <div>
          <label class="bk-sr" for="bk-phone">${e(t('phone'))}</label>
          <input class="bk-input" id="bk-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="20" placeholder="${e(t('phone'))}" required aria-describedby="bk-phone-hint">
          <p class="bk-hint" id="bk-phone-hint" data-phone-hint>${e(t('phoneHint'))}</p>
        </div>
        <div>
          <label class="bk-sr" for="bk-email">${e(t('email'))}</label>
          <input class="bk-input" id="bk-email" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" placeholder="${e(t('email'))}" required aria-describedby="bk-email-hint">
          <p class="bk-hint" id="bk-email-hint" data-email-hint>${e(t('emailHint'))}</p>
        </div>
        <div>
          <label class="bk-sr" for="bk-comment">${e(t('comment'))}</label>
          <input class="bk-input" id="bk-comment" name="comment" type="text" maxlength="500" placeholder="${e(t('comment'))}">
        </div>
      </div>
    </fieldset>

    <div class="bk-bottom">
      <div>
        <details class="bk-rules">
          <summary>${e(t('rules'))}</summary>
          <div class="bk-rules-body" data-rules></div>
        </details>
        <label class="bk-check">
          <input type="checkbox" name="rules" data-rules-check required>
          <span>${e(t('rulesAccept'))}</span>
        </label>
        <p class="bk-privacy">${e(t('privacy'))}<a href="${e(privacyUrl)}">${e(t('privacyLink'))}</a></p>
        <div class="bk-captcha" data-captcha></div>
      </div>
      <div>
        <button type="submit" class="bk-submit" data-submit>${e(t('submit'))}</button>
        <p class="bk-status" data-form-status role="status" aria-live="polite"></p>
      </div>
    </div>
  </form>
  <p class="bk-footnote" data-group-footer hidden></p>
</div>`;
}

export function mountBooking(root, api, { lang: rawLang, privacyUrl = 'privacy.html' } = {}) {
  const lang = pickLang(rawLang);
  const t = translator(lang);
  const ref = sessionRef();
  let unsubscribe = null;
  let onVisible = null;
  let config = null;          // z get_public_config — wspólny kod nie zna nazwy restauracji

  function teardown() {
    if (unsubscribe) unsubscribe();
    if (onVisible) document.removeEventListener('visibilitychange', onVisible);
    unsubscribe = null;
    onVisible = null;
  }

  const message = (content) => root.replaceChildren(h('div', { class: 'bk-card' }, h('div', { class: 'bk-message' }, h('p', {}, content))));

  async function loadConfig() {
    if (config) return config;
    config = await api.loadConfig();
    return config;
  }

  async function start() {
    teardown();
    message(t('loading'));
    try {
      await loadConfig();
    } catch (err) {
      console.error('Rezerwacje: konfiguracja', err);
      config = null;
      message([t('configError'), phoneLink(), '.']);
      return;
    }
    if (!config.restaurant.active) {
      message([t('disabled'), phoneLink(), '.']);
      return;
    }
    runWidget(config);
  }

  async function openInquiry(kind = 'group') {
    teardown();
    try {
      await loadConfig();
    } catch (err) {
      console.error('Rezerwacje: konfiguracja', err);
      config = null;
      message([t('configError'), phoneLink(), '.']);
      return;
    }
    if (!config.settings.inquiries) {
      message([t('iqErrDisabled'), phoneLink(), '.']);
      return;
    }
    root.scrollIntoView?.({ block: 'start' });
    mountInquiry(root, api, { lang, kind, settings: config.settings, privacyUrl, onBack: start });
  }

  function runWidget({ settings, hours, closed_dates: closedDates = [] }) {
    root.innerHTML = shell(t, lang, privacyUrl);
    const $ = (sel) => root.querySelector(sel);

    const el = {
      card: $('[data-card]'), month: $('[data-month]'), prev: $('[data-prev]'), next: $('[data-next]'),
      days: $('[data-days]'), summary: $('[data-summary]'), summaryHint: $('[data-summary-hint]'),
      minus: $('[data-minus]'), plus: $('[data-plus]'), party: $('[data-party]'), partyNote: $('[data-party-note]'),
      durations: $('[data-durations]'), slots: $('[data-slots]'),
      form: $('[data-form]'), name: $('#bk-name'), phone: $('#bk-phone'), email: $('#bk-email'), emailHint: $('[data-email-hint]'), comment: $('#bk-comment'),
      phoneHint: $('[data-phone-hint]'), rules: $('[data-rules]'), rulesCheck: $('[data-rules-check]'),
      captcha: $('[data-captcha]'), submit: $('[data-submit]'), formStatus: $('[data-form-status]'), groupFooter: $('[data-group-footer]'),
    };

    const openDays = new Map(hours.map((row) => [row.weekday, row]));
    const closed = new Set(closedDates);
    const today = todayInWarsaw();
    const lastDay = addDays(today, settings.booking_horizon_days);
    const durations = settings.durations_min;
    const askLink = () => h('button', { type: 'button', class: 'bk-linkbtn', text: t('askLink'), onclick: () => openInquiry('group') });

    const state = {
      date: null,
      viewMonth: monthIndex(today),
      party: Math.min(2, settings.max_party),
      duration: durations.includes(settings.default_duration_min) ? settings.default_duration_min : durations[0],
      slots: [],
      slotsState: 'loading',
      slotsSeq: 0,
      slotsNotice: null,
      time: null,
      token: null,
      captcha: null,
      captchaFailed: false,
      submitting: false,
      submitAttempted: false,
      touched: new Set(),
    };

    const isBookable = (iso) => iso >= today && iso <= lastDay && openDays.has(isoWeekday(iso)) && !closed.has(iso);

    function firstBookableFrom(iso) {
      for (let d = iso; d <= lastDay; d = addDays(d, 1)) {
        if (isBookable(d)) return d;
      }
      return null;
    }

    // ——— Kalendarz ———

    function renderCalendar(focusDate) {
      const year = Math.floor(state.viewMonth / 12);
      const month = state.viewMonth % 12;
      el.month.textContent = formatMonth(year, month, lang);
      el.prev.disabled = state.viewMonth <= monthIndex(today);
      el.next.disabled = state.viewMonth >= monthIndex(lastDay);

      const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
      const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const cells = Array.from({ length: offset }, () => h('span', { 'aria-hidden': 'true' }));

      const monthDates = [];
      for (let day = 1; day <= daysInMonth; day++) {
        const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const bookable = isBookable(iso);
        if (bookable) monthDates.push(iso);
        cells.push(h('button', {
          type: 'button',
          class: `bk-day${iso === today ? ' is-today' : ''}`,
          'data-date': iso,
          'aria-label': `${formatLongDate(iso, lang)}${iso === today ? `, ${t('today')}` : ''}${bookable ? '' : `, ${t('unavailableDay')}`}`,
          'aria-pressed': String(iso === state.date),
          disabled: !bookable,
          tabindex: '-1',
        }, String(day)));
      }
      el.days.replaceChildren(...cells);

      // Jeden dzień w kolejce Tab (roving tabindex): ten, na który przeszły strzałki,
      // inaczej wybrany, inaczej pierwszy dostępny w miesiącu.
      const rovingDate = [focusDate, state.date].find((d) => d && monthDates.includes(d)) ?? monthDates[0];
      const roving = rovingDate && el.days.querySelector(`[data-date="${rovingDate}"]`);
      if (roving) {
        roving.tabIndex = 0;
        if (focusDate) roving.focus();
      }
    }

    function selectDate(iso, { focus = false } = {}) {
      state.date = iso;
      state.time = null;
      state.slotsNotice = null;
      if (monthIndex(iso) !== state.viewMonth) state.viewMonth = monthIndex(iso);
      renderCalendar(focus ? iso : undefined);
      renderSummary();
      renderSubmit();
      return fetchSlots();
    }

    el.days.addEventListener('click', (e) => {
      const btn = e.target.closest('.bk-day');
      if (btn && !btn.disabled) selectDate(btn.dataset.date, { focus: true });
    });

    el.days.addEventListener('keydown', (e) => {
      const current = e.target.closest('.bk-day')?.dataset.date;
      if (!current) return;
      const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      let target = null;

      if (e.key in steps) {
        for (let d = addDays(current, steps[e.key]); d >= today && d <= lastDay; d = addDays(d, steps[e.key])) {
          if (isBookable(d)) { target = d; break; }
        }
      } else if (e.key === 'Home' || e.key === 'End') {
        const buttons = [...el.days.querySelectorAll('.bk-day:not(:disabled)')];
        target = (e.key === 'Home' ? buttons[0] : buttons.at(-1))?.dataset.date ?? null;
      } else {
        return;
      }

      e.preventDefault();
      if (!target) return;
      if (monthIndex(target) !== state.viewMonth) state.viewMonth = monthIndex(target);
      renderCalendar(target);
    });

    el.prev.addEventListener('click', () => { state.viewMonth -= 1; renderCalendar(); });
    el.next.addEventListener('click', () => { state.viewMonth += 1; renderCalendar(); });

    // ——— Goście i czas ———

    function renderParty() {
      el.party.textContent = String(state.party);
      el.minus.disabled = state.party <= 1;
      el.plus.disabled = state.party >= settings.max_party;
      el.partyNote.hidden = state.party < settings.max_party;
      el.partyNote.replaceChildren(...(settings.inquiries
        ? [t('biggerGroupAsk'), askLink()]
        : [t('biggerGroupCall'), phoneLink()]));
    }

    function changeParty(delta) {
      const next = Math.max(1, Math.min(settings.max_party, state.party + delta));
      if (next === state.party) return;
      state.party = next;
      renderParty();
      renderSummary();
      fetchSlots({ keepTime: true });
    }
    el.minus.addEventListener('click', () => changeParty(-1));
    el.plus.addEventListener('click', () => changeParty(1));

    function renderDurations() {
      el.durations.replaceChildren(...durations.map((m) => h('button', {
        type: 'button',
        class: 'bk-pill',
        'data-duration': m,
        'aria-pressed': String(m === state.duration),
        text: formatDuration(m, lang),
      })));
    }
    el.durations.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-duration]');
      if (!btn) return;
      const m = Number(btn.dataset.duration);
      if (m === state.duration) return;
      state.duration = m;
      for (const b of el.durations.children) b.setAttribute('aria-pressed', String(Number(b.dataset.duration) === m));
      renderSummary();
      fetchSlots({ keepTime: true });
    });

    // ——— Godziny ———

    async function fetchSlots({ keepTime = false, silent = false } = {}) {
      const seq = ++state.slotsSeq;
      if (!silent) {
        state.slotsState = 'loading';
        renderSlots();
      }

      let slots;
      try {
        slots = await api.getSlots(state.date, state.party, state.duration);
      } catch (err) {
        if (seq !== state.slotsSeq) return;
        console.error('Rezerwacje: wolne godziny', err);
        state.slotsState = 'error';
        renderSlots();
        return;
      }
      if (seq !== state.slotsSeq) return;

      state.slots = slots;
      state.slotsState = 'ready';
      if (state.time && !slots.includes(state.time)) {
        state.slotsNotice = keepTime ? t('slotGone', state.time) : null;
        state.time = null;
      }
      renderSlots();
      renderSummary();
      renderSubmit();
      return slots;
    }

    function renderSlots() {
      const parts = [];

      if (state.slotsState === 'loading') {
        parts.push(
          h('div', { class: 'bk-skeleton', 'aria-hidden': 'true' }, Array.from({ length: 6 }, () => h('span'))),
          h('p', { class: 'bk-sr', role: 'status', text: t('slotsLoading') }),
        );
      } else if (state.slotsState === 'error') {
        parts.push(h('p', { class: 'bk-status is-alert', role: 'alert' }, [
          t('slotsError'),
          h('button', {
            type: 'button', class: 'bk-linkbtn', text: t('retry'),
            onclick: () => fetchSlots(),
          }),
          t('orCall'), phoneLink(), '.',
        ]));
      } else {
        if (state.slotsNotice) {
          parts.push(h('p', { class: 'bk-status is-alert', role: 'alert', text: state.slotsNotice }));
        }
        if (state.slots.length === 0) {
          parts.push(h('p', { class: 'bk-status', role: 'status' }, [
            h('span', { class: 'bk-status-strong', text: t('noSlots') }),
            t('noSlotsHint'),
          ]));
        } else {
          parts.push(h('div', { class: 'bk-pills bk-pills-slots', role: 'group', 'aria-label': t('slotsGroup') },
            state.slots.map((time) => h('button', {
              type: 'button',
              class: 'bk-pill',
              'data-time': time,
              'aria-pressed': String(time === state.time),
              text: time,
            }))));
        }
      }
      el.slots.replaceChildren(...parts);
    }

    el.slots.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-time]');
      if (!btn) return;
      state.time = btn.dataset.time;
      state.slotsNotice = null;
      for (const b of el.slots.querySelectorAll('[data-time]')) {
        b.setAttribute('aria-pressed', String(b.dataset.time === state.time));
      }
      el.slots.querySelector('.bk-status.is-alert')?.remove();
      renderSummary();
      renderSubmit();
    });

    // ——— Podsumowanie ———

    function renderSummary() {
      el.summary.textContent = state.date
        ? `${formatShortDate(state.date, lang)} · ${formatPeople(state.party, lang)} · ${formatDuration(state.duration, lang)}`
        : t('noDays');
      el.summaryHint.textContent = state.time
        ? t('hours', state.time, addMinutesToTime(state.time, state.duration))
        : t('pickTime');
    }

    // ——— Formularz ———

    function errors() {
      return {
        time: !state.time,
        name: !el.name.value.trim(),
        phone: !normalizePhone(el.phone.value),
        email: !normalizeEmail(el.email.value),
        rules: !el.rulesCheck.checked,
        captcha: !state.token,
      };
    }

    function renderFieldErrors() {
      const err = errors();
      const show = (field) => err[field] && (state.submitAttempted || state.touched.has(field));

      el.name.setAttribute('aria-invalid', String(show('name')));
      root.querySelector('[data-error="name"]').hidden = !show('name');

      el.phone.setAttribute('aria-invalid', String(show('phone')));
      el.phoneHint.classList.toggle('is-alert', show('phone'));
      el.phoneHint.textContent = show('phone')
        ? (el.phone.value.trim() ? t('phoneBad') : t('phoneEmpty'))
        : t('phoneHint');

      el.email.setAttribute('aria-invalid', String(show('email')));
      el.emailHint.classList.toggle('is-alert', show('email'));
      el.emailHint.textContent = show('email')
        ? (el.email.value.trim() ? t('emailBad') : t('emailEmpty'))
        : t('emailHint');

      el.rulesCheck.setAttribute('aria-invalid', String(state.submitAttempted && err.rules));
    }

    function renderSubmit() {
      const incomplete = Object.values(errors()).some(Boolean);
      el.submit.setAttribute('aria-disabled', String(incomplete || state.submitting));
      el.submit.setAttribute('aria-busy', String(state.submitting));
      el.submit.replaceChildren(...(state.submitting
        ? [h('span', { class: 'bk-spinner', 'aria-hidden': 'true' }), t('submitting')]
        : [t('submit')]));
    }

    function setFormStatus(content, { alert = false } = {}) {
      el.formStatus.classList.toggle('is-alert', alert);
      el.formStatus.replaceChildren(...[].concat(content ?? []));
    }

    for (const [input, field] of [[el.name, 'name'], [el.phone, 'phone'], [el.email, 'email']]) {
      input.addEventListener('blur', () => {
        state.touched.add(field);
        renderFieldErrors();
      });
      input.addEventListener('input', () => {
        if (state.touched.has(field) || state.submitAttempted) renderFieldErrors();
        renderSubmit();
      });
    }
    el.phone.addEventListener('blur', () => {
      const normalized = normalizePhone(el.phone.value);
      if (normalized && normalized !== el.phone.value) {
        el.phone.value = normalized.replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
      }
    });
    el.rulesCheck.addEventListener('change', () => { renderFieldErrors(); renderSubmit(); });

    function missingSummary(err) {
      const names = [];
      if (err.time) names.push(t('missingTime'));
      if (err.name) names.push(t('missingName'));
      if (err.phone) names.push(t('missingPhone'));
      if (err.email) names.push(t('missingEmail'));
      if (err.rules) names.push(t('missingRules'));
      if (err.captcha && !state.captchaFailed) names.push(t('missingCaptcha'));
      return names.length ? t('missing', names.join(', ')) : null;
    }

    function focusFirstProblem(err) {
      if (err.time) (el.slots.querySelector('[data-time]') ?? el.slots).focus?.();
      else if (err.name) el.name.focus();
      else if (err.phone) el.phone.focus();
      else if (err.email) el.email.focus();
      else if (err.rules) el.rulesCheck.focus();
    }

    function errorMessage(code) {
      switch (code) {
        case 'slot_taken': return t('errSlotTaken');
        case 'unavailable': return t('errUnavailable');
        case 'limit': return [t('errLimit'), phoneLink(), '.'];
        case 'captcha': return t('errCaptcha');
        case 'invalid': return t('errInvalid');
        case 'network': return t('errNetwork');
        default: return [t('errServer'), phoneLink(), '.'];
      }
    }

    el.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.submitting) return;

      state.submitAttempted = true;
      renderFieldErrors();
      const err = errors();
      if (Object.values(err).some(Boolean)) {
        setFormStatus(missingSummary(err), { alert: true });
        focusFirstProblem(err);
        return;
      }

      state.submitting = true;
      setFormStatus(null);
      renderSubmit();

      const reservedDate = state.date;
      const payload = {
        date: state.date,
        time: state.time,
        party: state.party,
        duration: state.duration,
        name: el.name.value.trim(),
        phone: el.phone.value,
        email: normalizeEmail(el.email.value),
        comment: el.comment.value.trim() || null,
        acceptedRules: el.rulesCheck.checked,
        lang,
        ...(ref && { ref }),
      };
      const result = await api.reserve({ requestId: attempt.idFor(payload), turnstileToken: state.token, ...payload });

      state.submitting = false;

      if (result?.ok) {
        teardown();
        showConfirmation(result.reservation, result.email, normalizeEmail(el.email.value));
        return;
      }

      const code = result?.error ?? 'server';
      attempt.settle(code);
      // Zerwane połączenie: token nie został zużyty, zostaje.
      if (code !== 'network') {
        state.token = null;
        state.captcha?.reset();
      }

      if (code === 'slot_taken' || code === 'unavailable') {
        state.time = null;
        if (state.date === reservedDate) fetchSlots();
        renderSummary();
      }

      renderSubmit();
      setFormStatus(errorMessage(code), { alert: true });
    });

    // ——— Potwierdzenie ———

    function emailNote(status, address) {
      if (status === 'sent') return t('mailSent', address);
      if (status === 'failed') return t('mailFailed');
      if (status === 'demo') return 'To wersja pokazowa: rezerwacja nigdzie nie trafiła i mail nie wyjdzie.';
      return t('mailSkipped', address);
    }

    function showConfirmation(r, emailStatus, address) {
      const { restaurant } = config;
      const heading = h('h3', { tabindex: '-1', text: t('doneTitle', r.guest_name) });
      root.replaceChildren(h('div', { class: 'bk-card' }, h('div', { class: 'bk-done' }, [
        h('p', { class: 'bk-label', text: t('doneLabel') }),
        heading,
        h('p', { class: 'bk-done-when', text: `${formatLongDate(r.date, lang)} · ${r.time}-${r.end_time} · ${formatPeople(r.party_size, lang)}` }),
        h('p', { text: t('doneWhere', restaurant.name, restaurant.address) }),
        h('p', { text: emailNote(emailStatus, address) }),
        h('p', {}, [t('doneChange'), phoneLink(), '.']),
        h('button', { type: 'button', class: 'bk-again', text: t('again'), onclick: start }),
      ])));
      heading.focus();
    }

    // ——— Start ———

    const rulesText = settings.rules_translations?.[lang] || settings.rules_text || '';
    el.rules.replaceChildren(...rulesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => h('p', { text: line })));

    if (settings.inquiries) {
      el.groupFooter.hidden = false;
      el.groupFooter.replaceChildren(t('groupFooter', settings.max_party), askLink());
    }

    renderParty();
    renderDurations();
    renderFieldErrors();
    renderSubmit();

    const initial = firstBookableFrom(today);
    if (!initial) {
      renderCalendar();
      renderSummary();
      state.slotsState = 'ready';
      state.slots = [];
      renderSlots();
    } else {
      // Jeśli dziś nie ma już wolnych godzin (np. wieczorem), od razu pokaż najbliższy dzień, w którym są.
      (async () => {
        let date = initial;
        for (let i = 0; i < AUTO_ADVANCE_DAYS && date; i++) {
          const slots = await selectDate(date);
          if (!slots || slots.length > 0 || state.date !== date) return;
          date = firstBookableFrom(addDays(date, 1));
        }
      })();
    }

    api.mountCaptcha(el.captcha, {
      onToken: (token) => { state.token = token; renderSubmit(); },
      onExpire: () => { state.token = null; renderSubmit(); },
      onError: () => {
        state.token = null;
        renderSubmit();
        setFormStatus([t('captchaBroken'), phoneLink(), '.'], { alert: true });
      },
    }).then((captcha) => { state.captcha = captcha; }).catch((err) => {
      console.error('Rezerwacje: Turnstile', err);
      state.captchaFailed = true;
      setFormStatus([t('captchaLoad'), phoneLink(), '.'], { alert: true });
    });

    unsubscribe = api.onAvailabilityChange((date) => {
      if (date === state.date && state.slotsState !== 'loading') fetchSlots({ keepTime: true, silent: true });
    });

    // Gdyby połączenie realtime padło w tle — po powrocie do karty odświeżamy godziny.
    onVisible = () => {
      if (document.visibilityState === 'visible' && state.date && state.slotsState !== 'loading') {
        fetchSlots({ keepTime: true, silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
  }

  start();
  return { openInquiry, restart: start };
}
