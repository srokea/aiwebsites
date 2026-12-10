// DSaaS. Formularz „Poproś o termin”: wybór lokalizacji i rodzaju wizyty, preferowane dni i pora,
// imię, telefon, e-mail (nieobowiązkowy) i dwie osobne zgody (niezaznaczone). Bez pola na wolny tekst.
// mountRequest(root, { config, privacyUrl }), config = { TURNSTILE_SITE_KEY, LOCATIONS [{ code, name, phone, phoneHref }] }.
// Ten plik nie importuje ../config.js (testowalny w Node), konfigurację dostaje z zewnątrz.
// Teksty bezosobowo: bez zwrotów w drugiej osobie.
//
// Klasy (CSS robi główna sesja). Wszystko w jednym <form class="dr-form">:
//   dr-form            formularz
//   dr-group           <fieldset> grupy (lokalizacja, rodzaj wizyty, dni, pora)
//   dr-legend          <legend> grupy (też zgód)
//   dr-options         kontener opcji w grupie (flex/grid zawijany)
//   dr-days            dodatkowa klasa na dr-options grupy dni (6 krótkich pól: pon.-sob.)
//   dr-choice          <label> opcji: dr-choice-input (radio/checkbox) + dr-choice-text (napis)
//   dr-choice-input    pole radio/checkbox wewnątrz dr-choice
//   dr-choice-text     napis opcji
//   dr-field           <div> pola tekstowego: dr-label + dr-input + (dr-hint) + dr-error
//   dr-label           <label> pola
//   dr-input           <input> tekstowy (aria-invalid="true" przy błędzie)
//   dr-hint            podpowiedź pod polem
//   dr-error           komunikat błędu pod polem/grupą (atrybut hidden, gdy pusty)
//   dr-consents        <fieldset> ze zgodami; w środku dwa <label class="dr-consent">
//   dr-consent         <label> zgody: <input type=checkbox class="dr-consent-input"> + <span class="dr-consent-text">
//   dr-note            zdanie „Formularz nie służy do nagłych przypadków…”
//   dr-privacy         zdanie o prywatności (z linkiem)
//   dr-captcha         pojemnik Turnstile
//   dr-submit          przycisk wysyłki (aria-disabled="true" w trakcie), w środku opcjonalnie dr-spinner
//   dr-spinner         kółko w przycisku podczas wysyłania
//   dr-status          <p role="status"> komunikat pod przyciskiem; is-alert = błąd
//   dr-phone-link      link tel: w komunikatach błędów
//   dr-done            ekran końcowy (zastępuje formularz): dr-done-title (h3), dr-done-text (p)

import { h } from '../../rsaas/client/dom.js';
import { normalizePhone } from '../../rsaas/client/phone.js';
import { normalizeEmail } from '../../rsaas/client/email.js';
import {
  VISIT_KINDS, DAYS, TIMES_OF_DAY, KIND_CODES, TIME_CODES, RECALL_CONSENT_LABEL, REVIEW_CONSENT_LABEL,
  CONSENT_VERSION, CONSENT_VERSION_MESSAGE,
} from './options.js';

const REQUEST_TIMEOUT_MS = 25000;
const NAME_MAX = 80;
const FIELDS = ['location', 'kind', 'name', 'phone', 'email'];

// ——— Czysta walidacja (testowana w Node) ———

const wellFormed = (s) => (typeof s.toWellFormed === 'function' ? s.toWellFormed() : s);
const cleanName = (v) => (typeof v === 'string'
  // eslint-disable-next-line no-control-regex
  ? wellFormed(v).replace(/[\u0000-\u001f\u007f​-‏‪-‮⁠﻿]/g, ' ').replace(/\s+/g, ' ').trim()
  : '');

/**
 * values: { location, kind, days[], timeOfDay, name, phone, email, recallConsent, reviewConsent }.
 * Zwraca { errors: { pole: komunikat }, payload }; payload jest null, gdy są błędy.
 * `locations` (opcjonalnie): lista kodów dozwolonych lokalizacji.
 */
export function validateRequest(values = {}, locations = null) {
  const errors = {};
  const v = values ?? {};

  const location = typeof v.location === 'string' ? v.location : '';
  if (!location || (locations && !locations.includes(location))) errors.location = 'Proszę wybrać lokalizację.';

  const kind = typeof v.kind === 'string' ? v.kind : '';
  if (!KIND_CODES.includes(kind)) errors.kind = 'Proszę wybrać rodzaj wizyty.';

  const days = [...new Set((Array.isArray(v.days) ? v.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 6))]
    .sort((a, b) => a - b);

  const rawTime = v.timeOfDay === undefined || v.timeOfDay === null || v.timeOfDay === '' ? 'dowolna' : v.timeOfDay;
  const timeOfDay = TIME_CODES.includes(rawTime) ? rawTime : 'dowolna';

  const name = cleanName(v.name);
  if (!name) errors.name = 'Proszę podać imię.';
  else if (name.length > NAME_MAX) errors.name = `Imię może mieć najwyżej ${NAME_MAX} znaków.`;

  const phone = normalizePhone(v.phone);
  if (!phone) errors.phone = 'Proszę podać poprawny numer telefonu, np. 600 100 200.';

  const rawEmail = typeof v.email === 'string' ? v.email.trim() : '';
  const email = rawEmail ? normalizeEmail(rawEmail) : null;
  const recallConsent = v.recallConsent === true;
  const reviewConsent = v.reviewConsent === true;
  if (rawEmail && !email) errors.email = 'Ten adres e-mail wygląda na niepoprawny.';
  else if (!email && (recallConsent || reviewConsent)) errors.email = 'Przy zaznaczonej zgodzie potrzebny jest adres e-mail.';

  if (Object.keys(errors).length) return { errors, payload: null };
  return { errors, payload: { location, kind, days, timeOfDay, name, phone, email, recallConsent, reviewConsent } };
}

const prettyPhone = (p) => (p ?? '').replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');

// ——— Sieć ———

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Zawsze zwraca odpowiedź JSON funkcji albo { ok: false, error: 'network' | 'server' }. Nigdy nie rzuca. */
export async function postJson(path, payload) {
  let res;
  try {
    res = await withTimeout(fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }), REQUEST_TIMEOUT_MS);
  } catch {
    return { ok: false, error: 'network' };
  }
  try {
    return await res.json();
  } catch {
    return { ok: false, error: 'server' };
  }
}

let turnstileScript;
function loadTurnstile() {
  turnstileScript ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => reject(new Error('Turnstile nie wczytał się'));
    document.head.appendChild(s);
  });
  return turnstileScript;
}

async function mountCaptcha(el, siteKey, { onToken, onExpire, onError }) {
  const turnstile = await loadTurnstile();
  // 'flexible' ma min. 300 px; w węższym pojemniku widget byłby ucięty, więc wtedy 'compact' (150 px).
  const size = el.clientWidth && el.clientWidth < 300 ? 'compact' : 'flexible';
  const id = turnstile.render(el, {
    sitekey: siteKey, theme: 'light', language: 'pl', size,
    callback: onToken, 'expired-callback': onExpire, 'error-callback': onError,
  });
  return { reset: () => turnstile.reset(id), remove: () => turnstile.remove(id) };
}

// ——— Formularz ———

export function mountRequest(root, { config, privacyUrl = 'privacy.html' }) {
  const locations = config.LOCATIONS ?? [];
  const state = { token: null, captcha: null, requestId: null, submitting: false, tried: false };

  const phoneLink = (place) => h('a', { class: 'dr-phone-link', href: place.phoneHref, text: place.phone });
  /** „Proszę zadzwonić: 727 535 444.” z telefonem wybranej lokalizacji (albo ze wszystkimi, gdy nie wybrano). */
  function callUs(lead, verb = 'Proszę zadzwonić') {
    const chosen = locations.find((l) => l.code === currentValues().location);
    const list = chosen ? [chosen] : locations;
    const out = [`${lead} ${verb}: `];
    list.forEach((place, i) => {
      if (i) out.push('; ');
      if (!chosen && list.length > 1) out.push(`${place.name} `);
      out.push(phoneLink(place));
    });
    out.push('.');
    return out;
  }

  const errors = Object.fromEntries(FIELDS.map((f) => [f, h('p', { class: 'dr-error', id: `dr-err-${f}`, hidden: true })]));

  function choiceGroup({ field, legend, type, items, checked, extraClass = '' }) {
    const inputs = items.map(([value]) => h('input', {
      class: 'dr-choice-input', type, name: field, value, checked: checked === value,
    }));
    const group = h('fieldset', { class: 'dr-group', 'aria-describedby': errors[field] ? `dr-err-${field}` : null }, [
      h('legend', { class: 'dr-legend', text: legend }),
      h('div', { class: `dr-options ${extraClass}`.trim() }, items.map(([, label], i) => h('label', { class: 'dr-choice' }, [
        inputs[i], h('span', { class: 'dr-choice-text', text: label }),
      ]))),
      errors[field] ?? null,
    ]);
    return { group, inputs };
  }

  const loc = choiceGroup({ field: 'location', legend: 'Lokalizacja', type: 'radio', items: locations.map((l) => [l.code, l.name]) });
  const kind = choiceGroup({ field: 'kind', legend: 'Rodzaj wizyty', type: 'radio', items: Object.entries(VISIT_KINDS) });
  const days = choiceGroup({ field: 'days', legend: 'Preferowane dni (nieobowiązkowo)', type: 'checkbox', items: Object.entries(DAYS), extraClass: 'dr-days' });
  const time = choiceGroup({ field: 'timeOfDay', legend: 'Pora dnia', type: 'radio', items: Object.entries(TIMES_OF_DAY), checked: 'dowolna' });

  function textField({ field, label, hint, attrs }) {
    const id = `dr-${field}`;
    const describedBy = [hint ? `dr-hint-${field}` : null, `dr-err-${field}`].filter(Boolean).join(' ');
    const input = h('input', { class: 'dr-input', id, name: field, 'aria-describedby': describedBy, ...attrs });
    return {
      input,
      node: h('div', { class: 'dr-field' }, [
        h('label', { class: 'dr-label', for: id, text: label }),
        input,
        hint ? h('p', { class: 'dr-hint', id: `dr-hint-${field}`, text: hint }) : null,
        errors[field],
      ]),
    };
  }
  const nameF = textField({ field: 'name', label: 'Imię', attrs: { type: 'text', autocomplete: 'given-name', maxlength: String(NAME_MAX) } });
  const phoneF = textField({ field: 'phone', label: 'Telefon', attrs: { type: 'tel', autocomplete: 'tel', inputmode: 'tel', maxlength: '20' } });
  const emailF = textField({
    field: 'email', label: 'E-mail (nieobowiązkowo)', hint: 'Potrzebny do potwierdzenia i przypomnień.',
    attrs: { type: 'email', autocomplete: 'email', inputmode: 'email', maxlength: '254' },
  });

  // Zgody zawsze startują niezaznaczone.
  const recall = h('input', { class: 'dr-consent-input', type: 'checkbox', name: 'recallConsent' });
  const showReview = config.REVIEW_CONSENT !== false;
  const review = showReview ? h('input', { class: 'dr-consent-input', type: 'checkbox', name: 'reviewConsent' }) : null;
  const consents = h('fieldset', { class: 'dr-consents' }, [
    h('legend', { class: 'dr-legend', text: 'Zgody (nieobowiązkowo)' }),
    h('label', { class: 'dr-consent' }, [recall, h('span', { class: 'dr-consent-text', text: RECALL_CONSENT_LABEL })]),
    review && h('label', { class: 'dr-consent' }, [review, h('span', { class: 'dr-consent-text', text: REVIEW_CONSENT_LABEL })]),
  ].filter(Boolean));

  const captchaBox = h('div', { class: 'dr-captcha' });
  const submit = h('button', { type: 'submit', class: 'dr-submit' });
  const status = h('p', { class: 'dr-status', role: 'status', 'aria-live': 'polite' });
  // „Spróbuj ponownie”: zeruje widget Turnstile (nowy token) i czyści komunikat.
  const retry = h('button', { type: 'button', class: 'dr-retry', hidden: true, text: 'Spróbuj ponownie' });
  retry.addEventListener('click', () => {
    state.token = null;
    retry.hidden = true;
    status.classList.remove('is-alert');
    status.textContent = '';
    state.captcha?.reset?.();
  });

  const form = h('form', { class: 'dr-form', novalidate: true }, [
    loc.group, kind.group, days.group, time.group,
    nameF.node, phoneF.node, emailF.node,
    consents,
    h('p', { class: 'dr-note', text: 'Formularz nie służy do nagłych przypadków. Wtedy prosimy o telefon.' }),
    h('p', { class: 'dr-privacy' }, ['Dane z formularza służą do umówienia wizyty. Szczegóły w ', h('a', { href: privacyUrl, text: 'polityce prywatności' }), '.']),
    captchaBox,
    submit,
    status,
    retry,
  ]);

  const checkedValue = (inputs) => inputs.find((i) => i.checked)?.value ?? '';
  function currentValues() {
    return {
      location: checkedValue(loc.inputs),
      kind: checkedValue(kind.inputs),
      days: days.inputs.filter((i) => i.checked).map((i) => Number(i.value)),
      timeOfDay: checkedValue(time.inputs),
      name: nameF.input.value,
      phone: phoneF.input.value,
      email: emailF.input.value,
      recallConsent: recall.checked,
      reviewConsent: review ? review.checked : false,
    };
  }
  const validate = () => validateRequest(currentValues(), locations.map((l) => l.code));

  const markers = {
    location: loc.inputs, kind: kind.inputs, name: [nameF.input], phone: [phoneF.input], email: [emailF.input],
  };
  function showErrors(found) {
    for (const f of FIELDS) {
      const msg = found[f] ?? '';
      errors[f].textContent = msg;
      errors[f].hidden = !msg;
      for (const el of markers[f]) el.setAttribute('aria-invalid', String(Boolean(msg)));
    }
  }

  function renderSubmit() {
    submit.setAttribute('aria-disabled', String(state.submitting));
    submit.replaceChildren(...(state.submitting
      ? [h('span', { class: 'dr-spinner', 'aria-hidden': 'true' }), 'Wysyłanie…']
      : ['Poproś o termin']));
  }

  function onChange() {
    if (state.tried) showErrors(validate().errors);
  }
  form.addEventListener('input', onChange);
  form.addEventListener('change', onChange);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.submitting) return;
    state.tried = true;
    retry.hidden = true;
    const { errors: found, payload } = validate();
    showErrors(found);
    status.classList.remove('is-alert');
    const firstBad = FIELDS.find((f) => found[f]);
    if (firstBad) {
      status.classList.add('is-alert');
      status.textContent = 'Proszę poprawić zaznaczone pola.';
      markers[firstBad][0]?.focus();
      return;
    }
    if (!state.token) {
      status.classList.add('is-alert');
      status.textContent = 'Proszę poczekać na sprawdzenie zabezpieczenia i spróbować ponownie.';
      retry.hidden = false;
      return;
    }

    state.requestId ??= crypto.randomUUID();
    state.submitting = true;
    status.textContent = '';
    renderSubmit();
    const res = await postJson('/api/request', { requestId: state.requestId, ...payload, consentVersion: CONSENT_VERSION, turnstileToken: state.token });
    state.submitting = false;
    renderSubmit();

    if (res?.ok) {
      state.captcha?.remove?.();
      showDone(payload, res);
      return;
    }
    const code = res?.error ?? 'server';
    // Po błędzie sieci zostaje to samo requestId (serwer rozpozna powtórkę); po odpowiedzi serwera zaczynamy od nowa.
    if (code !== 'network') {
      state.requestId = null;
      state.token = null;
      state.captcha?.reset?.();
    }
    status.classList.add('is-alert');
    status.replaceChildren(...({
      limit: callUs('Przyjęliśmy już kilka próśb z tych danych.'),
      busy: callUs('Formularz chwilowo przeciążony —', 'prosimy zadzwonić'),
      disabled: callUs('Formularz jest chwilowo wyłączony.'),
      consent_version: [CONSENT_VERSION_MESSAGE],
      captcha: ['Nie udało się potwierdzić zabezpieczenia. Proszę spróbować jeszcze raz.'],
      invalid: ['Nie udało się przyjąć formularza. Proszę sprawdzić dane i spróbować jeszcze raz.'],
      network: ['Brak połączenia. Dane zostały w formularzu, proszę spróbować ponownie.'],
    }[code] ?? callUs('Coś poszło nie tak po naszej stronie.')));
  });

  function showDone(p, res) {
    const heading = h('h3', { class: 'dr-done-title', tabindex: '-1', text: `Dziękujemy, ${p.name}.` });
    // Powtórka tej samej prośby (replay): maila nie wysyłamy drugi raz, więc tekst nie obiecuje „wysłaliśmy”.
    // Przy zwykłym zgłoszeniu mail idzie w tle, więc też nie twierdzimy, że już wyszedł.
    const mailLine = !p.email ? null : (res?.replay
      ? 'Ta prośba jest już u nas. Oddzwonimy na podany numer.'
      : `Potwierdzenie przyjdzie na adres ${p.email}.`);
    root.replaceChildren(h('div', { class: 'dr-done', role: 'status' }, [
      heading,
      h('p', { class: 'dr-done-text', text: `Oddzwonimy na numer ${prettyPhone(p.phone)}.` }),
      mailLine ? h('p', { class: 'dr-done-text', text: mailLine }) : null,
    ]));
    heading.focus();
  }

  root.replaceChildren(form);
  renderSubmit();

  mountCaptcha(captchaBox, config.TURNSTILE_SITE_KEY, {
    onToken: (token) => { state.token = token; },
    onExpire: () => { state.token = null; },
    onError: () => {
      state.token = null;
      status.classList.add('is-alert');
      status.replaceChildren(...callUs('Nie udało się uruchomić zabezpieczenia formularza.'));
      retry.hidden = false;
    },
  }).then((c) => { state.captcha = c; }).catch((e) => {
    console.error('Formularz: Turnstile', e);
    status.classList.add('is-alert');
    status.replaceChildren(...callUs('Nie udało się wczytać zabezpieczenia formularza.'));
  });
}
