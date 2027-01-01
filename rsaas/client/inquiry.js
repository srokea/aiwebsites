// Zapytanie o większą grupę (ponad limit online) albo lokal na wyłączność.
// To NIE jest rezerwacja: trafia do panelu („Zapytania”) i na skrzynkę restauracji, która odpisuje gościowi.
// mountInquiry(root, api, { lang, kind, settings, privacyUrl, onBack }) — w tym samym miejscu co kalendarz.

import { todayInWarsaw, addDays, formatLongDate, formatPeople } from './format.js';
import { normalizePhone } from './phone.js';
import { normalizeEmail } from './email.js';
import { createAttempt } from './attempt.js';
import { h } from './dom.js';
import { translator } from './i18n.js';
import { RESTAURANT_PHONE, RESTAURANT_PHONE_HREF } from '../config.js';

const phoneLink = () => h('a', { href: RESTAURANT_PHONE_HREF, text: RESTAURANT_PHONE });

export function mountInquiry(root, api, { lang, kind = 'group', settings, privacyUrl = 'privacy.html', onBack }) {
  const t = translator(lang);
  const today = todayInWarsaw();
  const attempt = createAttempt();
  const minGroup = settings.max_party + 1;
  const state = { kind: kind === 'exclusive' ? 'exclusive' : 'group', token: null, captcha: null, submitting: false, tried: false };

  const field = (label, input, hint) => h('div', { class: 'bk-iq-field' }, [
    h('label', { class: 'bk-label', for: input.id, text: label }), input, hint ?? null,
  ]);
  const input = (attrs) => h('input', { class: 'bk-input', ...attrs });

  const kindGroup = h('div', { class: 'bk-pills bk-pills-kind', role: 'radiogroup', 'aria-label': t('iqKind') });
  const date = input({ id: 'iq-date', type: 'date', min: today, max: addDays(today, 730), required: true });
  const time = input({ id: 'iq-time', type: 'time', step: '900' });
  const party = input({ id: 'iq-party', type: 'number', inputmode: 'numeric', min: '1', max: '500', required: true });
  const partyHint = h('p', { class: 'bk-hint', 'aria-live': 'polite' });
  const name = input({ id: 'iq-name', type: 'text', autocomplete: 'name', maxlength: '80', required: true });
  const phone = input({ id: 'iq-phone', type: 'tel', autocomplete: 'tel', inputmode: 'tel', maxlength: '20', required: true });
  const email = input({ id: 'iq-email', type: 'email', autocomplete: 'email', inputmode: 'email', maxlength: '254', required: true });
  const msg = h('textarea', { id: 'iq-msg', class: 'bk-input bk-textarea', rows: '3', maxlength: '1000', placeholder: t('iqMessagePh') });
  const captchaBox = h('div', { class: 'bk-captcha' });
  const submit = h('button', { type: 'submit', class: 'bk-submit' });
  const status = h('p', { class: 'bk-status', role: 'status', 'aria-live': 'polite' });
  const title = h('h3', { class: 'bk-iq-title', tabindex: '-1', text: t('iqTitle') });

  function renderKind() {
    kindGroup.replaceChildren(...[['group', 'iqGroup'], ['exclusive', 'iqExclusive']].map(([k, key]) => h('button', {
      type: 'button', class: 'bk-pill', role: 'radio', 'aria-checked': String(state.kind === k), 'aria-pressed': String(state.kind === k),
      text: t(key), onclick: () => { state.kind = k; renderKind(); renderParty(); },
    })));
  }

  function partyError() {
    const n = Number(party.value);
    if (!Number.isInteger(n) || n < 1 || n > 500) return true;
    return state.kind === 'group' && n < minGroup;
  }
  function renderParty() {
    party.min = state.kind === 'group' ? String(minGroup) : '1';
    const bad = party.value !== '' && partyError();
    party.setAttribute('aria-invalid', String(bad || (state.tried && party.value === '')));
    partyHint.classList.toggle('is-alert', bad);
    partyHint.textContent = bad && state.kind === 'group' && Number(party.value) >= 1 ? t('iqPartyError', settings.max_party) : '';
  }
  party.addEventListener('input', renderParty);

  function errors() {
    return {
      date: !date.value || date.value < today,
      party: partyError(),
      name: !name.value.trim(),
      phone: !normalizePhone(phone.value),
      email: !normalizeEmail(email.value),
      captcha: !state.token,
    };
  }

  function renderSubmit() {
    submit.setAttribute('aria-disabled', String(Object.values(errors()).some(Boolean) || state.submitting));
    submit.replaceChildren(...(state.submitting
      ? [h('span', { class: 'bk-spinner', 'aria-hidden': 'true' }), t('iqSubmitting')]
      : [t('iqSubmit')]));
  }
  for (const el of [date, time, party, name, phone, email]) el.addEventListener('input', renderSubmit);

  const form = h('form', { class: 'bk-form bk-iq', novalidate: true }, [
    h('p', { class: 'bk-iq-intro', text: t('iqIntro', settings.max_party) }),
    h('fieldset', {}, [h('legend', { class: 'bk-label', text: t('iqKind') }), kindGroup]),
    h('div', { class: 'bk-iq-grid' }, [
      field(t('iqDate'), date),
      field(t('iqTime'), time),
      field(t('iqParty'), party, partyHint),
    ]),
    h('div', { class: 'bk-iq-grid' }, [
      field(t('name'), name),
      field(t('phone'), phone, h('p', { class: 'bk-hint', text: t('phoneHint') })),
      field(t('email'), email),
    ]),
    field(t('iqMessage'), msg),
    h('p', { class: 'bk-privacy' }, [t('privacy'), h('a', { href: privacyUrl, text: t('privacyLink') })]),
    captchaBox,
    h('div', { class: 'bk-iq-actions' }, [submit, h('button', { type: 'button', class: 'bk-again', text: t('iqBack'), onclick: () => cleanup(onBack) })]),
    status,
  ]);

  function cleanup(next) {
    state.captcha?.remove?.();
    next?.();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.submitting) return;
    state.tried = true;
    renderParty();
    const err = errors();
    for (const [el, key] of [[date, 'date'], [name, 'name'], [phone, 'phone'], [email, 'email']]) el.setAttribute('aria-invalid', String(err[key]));
    if (Object.values(err).some(Boolean)) {
      const names = [];
      if (err.date) names.push(t('iqDate').toLowerCase());
      if (err.party) names.push(t('iqParty').toLowerCase());
      if (err.name) names.push(t('missingName'));
      if (err.phone) names.push(t('missingPhone'));
      if (err.email) names.push(t('missingEmail'));
      if (err.captcha) names.push(t('missingCaptcha'));
      status.classList.add('is-alert');
      status.textContent = t('missing', names.join(', '));
      ({ date, party, name, phone, email })[['date', 'party', 'name', 'phone', 'email'].find((k) => err[k])]?.focus();
      return;
    }

    state.submitting = true;
    status.textContent = '';
    renderSubmit();
    const payload = {
      kind: state.kind,
      date: date.value,
      time: time.value || null,
      party: Number(party.value),
      name: name.value.trim(),
      phone: phone.value,
      email: normalizeEmail(email.value),
      message: msg.value.trim() || null,
      lang,
    };
    const res = await api.sendInquiry({ requestId: attempt.idFor(payload), turnstileToken: state.token, ...payload });
    state.submitting = false;

    if (res?.ok) {
      showDone(name.value.trim(), normalizeEmail(email.value), Number(party.value), date.value);
      return;
    }
    const code = res?.error ?? 'server';
    attempt.settle(code);
    if (code !== 'network') {
      state.token = null;
      state.captcha?.reset();
    }
    renderSubmit();
    status.classList.add('is-alert');
    status.replaceChildren(...({
      limit: [t('iqErrLimit'), phoneLink(), '.'],
      disabled: [t('iqErrDisabled'), phoneLink(), '.'],
      too_small: [t('iqPartyError', settings.max_party)],
      captcha: [t('errCaptcha')],
      invalid: [t('errInvalid')],
      network: [t('errNetwork')],
    }[code] ?? [t('errServer'), phoneLink(), '.']));
  });

  function showDone(guest, address, n, d) {
    const heading = h('h3', { tabindex: '-1', text: t('iqDoneTitle', guest) });
    root.replaceChildren(h('div', { class: 'bk-card' }, h('div', { class: 'bk-done' }, [
      h('p', { class: 'bk-label', text: t('iqDoneLabel') }),
      heading,
      h('p', { class: 'bk-done-when', text: `${formatLongDate(d, lang)} · ${formatPeople(n, lang)}` }),
      h('p', { text: t('iqDoneText', address) }),
      h('button', { type: 'button', class: 'bk-again', text: t('iqBack'), onclick: () => onBack?.() }),
    ])));
    heading.focus();
  }

  root.replaceChildren(h('div', { class: 'bk-card' }, [h('div', { class: 'bk-iq-head' }, title), form]));
  renderKind();
  renderParty();
  renderSubmit();
  title.focus();

  api.mountCaptcha(captchaBox, {
    onToken: (token) => { state.token = token; renderSubmit(); },
    onExpire: () => { state.token = null; renderSubmit(); },
    onError: () => { state.token = null; renderSubmit(); status.replaceChildren(t('captchaBroken'), phoneLink(), '.'); },
  }).then((c) => { state.captcha = c; }).catch((err) => {
    console.error('Zapytanie: Turnstile', err);
    status.replaceChildren(t('captchaLoad'), phoneLink(), '.');
  });
}
