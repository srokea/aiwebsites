// RSaaS. Zamówienie jedzenia na stronie gościa: karta z przyciskami „+”, koszyk i formularz.
//
// mountOrder({ root, api, menu, texts }) — root to kontener z kartą (menu-html.js), menu to wersja wbudowana w stronę,
// api z order-api.js albo guest-demo-api.js. Płatność zawsze przy odbiorze lub u kierowcy, nic nie idzie online.
// Cenę ostateczną liczy baza; gdy jest inna niż pokazana, gość dostaje nową sumę i musi kliknąć jeszcze raz.
import { h } from './dom.js';
import { normalizePhone } from './phone.js';
import { normalizeEmail } from './email.js';
import { menuHtml } from './menu-html.js';
import { readRef } from './booking.js';
import {
  formatPrice, findItem, orderable, groupsOf, optionPrice, priceLine, cleanCart, addLine, totals, countItems, formatItems, inCart, sameMenu,
  MAX_QTY, NOTE_MAX,
} from './order-logic.js';
import { RESTAURANT_PHONE, RESTAURANT_PHONE_HREF } from '../config.js';

const CART_KEY = 'rsaas-koszyk';
const CART_TTL = 12 * 3600 * 1000;
const TRY_KEY = 'rsaas-proba';
const TRY_TTL = 15 * 60 * 1000;
const PAYMENT = { cash: 'Gotówka', card: 'Karta' };

const phoneLink = () => h('a', { href: RESTAURANT_PHONE_HREF, text: RESTAURANT_PHONE });
const icon = (d) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
};
const closeButton = (dialog, label = 'Zamknij') => h('button', { type: 'button', class: 'or-close', 'aria-label': label, onclick: () => dialog.close() }, icon('M6 6l12 12M18 6L6 18'));

export function mountOrder({ root, api, menu: builtIn, art, city = '', statusUrl = 'zamowienie/', termsUrl = 'regulamin.html', privacyUrl = 'privacy.html' }) {
  let menu = builtIn;
  let config = null;
  let configFailed = false;
  let lines = [];
  let cartNotice = null;
  let saved = [];   // koszyk z poprzedniej wizyty: wchodzi dopiero, gdy znamy aktualne menu z bazy

  // ——— Koszyk zapamiętany w tej przeglądarce (tylko dania, bez danych gościa) ———
  try {
    const stored = JSON.parse(localStorage.getItem(CART_KEY));
    if (stored && Date.now() - stored.at < CART_TTL && Array.isArray(stored.lines)) saved = stored.lines;
  } catch { /* prywatny tryb albo popsuty zapis: pusty koszyk */ }
  const save = () => {
    try {
      const all = [...saved, ...lines];
      if (all.length) localStorage.setItem(CART_KEY, JSON.stringify({ at: Date.now(), lines: all }));
      else localStorage.removeItem(CART_KEY);
    } catch { /* jak wyżej */ }
  };

  const size = () => root.dataset.size;

  // ——— Pasek na dole ekranu ———
  const bar = h('button', { type: 'button', class: 'or-bar', hidden: true, onclick: () => openCart() });
  const live = h('p', { class: 'bk-sr', role: 'status', 'aria-live': 'polite' });
  document.body.append(bar, live);

  function changed() {
    save();
    bar.hidden = lines.length === 0;
    document.body.classList.toggle('has-order', lines.length > 0);
    bar.replaceChildren(h('span', { class: 'or-bar-count', text: String(countItems(lines)) }), h('span', { text: 'Twoje zamówienie' }), h('span', { class: 'or-bar-total', text: formatPrice(totals(menu, lines).subtotal) }));
    // Przycisk „+” zawsze znaczy „dodaj”. To, co już wybrane (osobno każdy rozmiar), stoi pod daniem i otwiera zamówienie.
    for (const row of root.querySelectorAll('[data-item]')) {
      const text = inCart(menu, lines, row.dataset.item);
      let picked = row.querySelector('.mn-picked');
      if (!text) { picked?.remove(); continue; }
      if (!picked) {
        picked = h('button', { type: 'button', class: 'mn-picked', onclick: () => openCart() });
        row.append(picked);
      }
      picked.replaceChildren(h('span', { text: 'W zamówieniu: ' }), h('b', { text }));
    }
    if (cart.open) renderCart();
  }

  function add(line, name) {
    const next = addLine(lines, line);
    if (!next) {
      live.textContent = `Więcej już się nie zmieści. Przy dużym zamówieniu zadzwoń: ${RESTAURANT_PHONE}.`;
      return false;
    }
    lines = next;
    live.textContent = `Dodano: ${name}. W zamówieniu: ${formatItems(countItems(lines))}.`;
    changed();
    return true;
  }

  // ——— Okno dania: rozmiar, dodatki, uwaga ———
  const itemDialog = h('dialog', { class: 'or-dialog or-item', 'aria-labelledby': 'or-item-title' });
  itemDialog.addEventListener('click', (e) => { if (e.target === itemDialog) itemDialog.close(); });

  function openItem(item) {
    const groups = groupsOf(menu, item);
    const line = { item: item.id, options: [], qty: 1 };
    if (item.sizes) line.size = item.sizes.some((s) => s.id === size()) ? size() : item.sizes[0].id;

    const body = h('div', { class: 'or-body' });
    const submit = h('button', { type: 'button', class: 'or-submit' });
    const qty = h('output', { class: 'or-qty-n', 'aria-live': 'polite' });
    const minus = h('button', { type: 'button', class: 'or-round', 'aria-label': 'Mniej', onclick: () => setQty(-1) }, '−');
    const plus = h('button', { type: 'button', class: 'or-round', 'aria-label': 'Więcej', onclick: () => setQty(1) }, '+');
    const alert = h('p', { class: 'or-alert', role: 'alert' });
    const setQty = (d) => { line.qty = Math.min(MAX_QTY, Math.max(1, line.qty + d)); refresh(); };

    const extras = groups.map((g) => {
      const single = g.max === 1;
      const inputs = g.options.filter((o) => !o.off).map((o) => {
        const price = h('span', { class: 'or-opt-price' });
        const input = h('input', { type: single ? 'radio' : 'checkbox', name: `or-${g.id}`, value: o.id, onchange: refresh });
        return { o, input, price, el: h('label', { class: 'or-opt' }, [input, h('span', { class: 'or-opt-name', text: o.name }), price]) };
      });
      return { g, inputs, el: h('fieldset', { class: 'or-group', 'data-group': g.id }, [
        h('legend', {}, [g.name, h('span', { class: 'or-legend-note', text: g.min > 0 ? ' wybierz' : g.max < g.options.length ? ` do ${g.max}` : ' jeśli chcesz' })]), h('div', { class: 'or-opts' }, inputs.map((i) => i.el)),
      ]) };
    });

    function refresh() {
      line.options = [];
      for (const { g, inputs } of extras) {
        const picked = inputs.filter((i) => i.input.checked);
        for (const i of inputs) {
          const p = optionPrice(i.o, line.size);
          i.el.hidden = p === null;
          i.price.textContent = p ? `+ ${formatPrice(p)}` : '';
          if (g.max > 1) i.input.disabled = !i.input.checked && picked.length >= g.max;
          if (i.input.checked && p !== null) line.options.push(i.o.id);
        }
      }
      qty.textContent = String(line.qty);
      minus.disabled = line.qty <= 1;
      plus.disabled = line.qty >= MAX_QTY;
      const priced = priceLine(menu, line);
      submit.textContent = priced.ok ? `Dodaj · ${formatPrice(priced.total)}` : 'Dodaj';
      alert.textContent = '';
    }

    const already = inCart(menu, lines, item.id);
    const note = h('input', { class: 'bk-input', id: 'or-note', type: 'text', maxlength: NOTE_MAX, placeholder: line.size && groups.some((g) => g.id === 'skladniki') ? 'np. warzywa: papryka i oliwki' : 'np. bez cebuli' });
    submit.addEventListener('click', () => {
      const missing = extras.find(({ g, inputs }) => inputs.filter((i) => i.input.checked).length < g.min);
      if (missing) {
        alert.textContent = `Wybierz: ${missing.g.name.toLowerCase()}.`;
        missing.inputs[0].input.focus();
        return;
      }
      const text = note.value.trim();
      if (add({ ...line, ...(text && { note: text }) }, item.name)) itemDialog.close();
      else alert.textContent = live.textContent;
    });

    body.append(...[
      item.desc && h('p', { class: 'or-desc', text: item.desc }),
      already && h('p', { class: 'or-already', text: `Masz już w zamówieniu: ${already}. Teraz dodajesz kolejną pozycję.` }),
      item.sizes && h('fieldset', { class: 'or-group' }, [h('legend', { text: 'Rozmiar' }), h('div', { class: 'or-sizes' }, item.sizes.map((s) => h('label', { class: 'or-size' }, [
        h('input', { type: 'radio', name: 'or-size', value: s.id, checked: s.id === line.size, onchange: () => { line.size = s.id; refresh(); } }),
        h('span', { class: 'or-size-name', text: s.label }), h('span', { text: formatPrice(s.price) }),
      ])))]),
      ...extras.map((x) => x.el),
      h('div', { class: 'or-group' }, [h('label', { class: 'or-label', for: 'or-note', text: 'Uwaga dla kuchni' }), note]),
      alert,
    ].filter(Boolean));

    itemDialog.replaceChildren(
      h('div', { class: 'or-head' }, [h('h2', { id: 'or-item-title', text: item.name }), closeButton(itemDialog)]),
      body,
      h('div', { class: 'or-foot' }, [h('div', { class: 'or-qty' }, [minus, qty, plus]), submit]),
    );
    refresh();
    itemDialog.showModal();
  }

  // ——— Okno zamówienia ———
  const cart = h('dialog', { class: 'or-dialog or-cart', 'aria-labelledby': 'or-cart-title' });
  cart.addEventListener('click', (e) => { if (e.target === cart) cart.close(); });
  // Po usunięciu ostatniego dania pasek znika, więc fokus nie ma dokąd wrócić: przenosimy go do karty.
  cart.addEventListener('close', () => { if (bar.hidden) { root.tabIndex = -1; root.focus({ preventScroll: true }); } });
  document.body.append(itemDialog, cart);

  const state = { mode: null, when: null, payment: null, token: null, captcha: null, submitting: false, attempted: false };
  const list = h('div', { class: 'or-lines' });
  const sums = h('div', { class: 'or-sums' });
  const status = h('p', { class: 'or-alert', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'or-submit' });
  const field = {};

  function input(name, label, attrs = {}, hint) {
    const el = h('input', { class: 'bk-input', id: `or-${name}`, name, type: 'text', ...attrs });
    const error = h('p', { class: 'bk-hint is-alert', id: `or-${name}-error`, hidden: true });
    el.setAttribute('aria-describedby', `or-${name}-error`);
    el.addEventListener('input', () => { if (state.attempted) showErrors(); });
    field[name] = { el, error };
    return h('div', { class: `or-field or-f-${name}` }, [h('label', { class: 'or-label', for: `or-${name}`, text: label }), el, hint && h('p', { class: 'bk-hint', text: hint }), error]);
  }

  function choice(name, legend, options, onPick) {
    return h('fieldset', { class: 'or-group' }, [h('legend', { text: legend }), h('div', { class: 'or-seg' }, options.map(([value, label]) => h('label', {}, [
      h('input', { type: 'radio', name: `or-${name}`, value, checked: state[name] === value, onchange: () => { state[name] = value; onPick?.(); renderCart(); } }), h('span', { text: label }),
    ])))]);
  }

  /** Sposoby odbioru i płatności z bazy. Obsługa może je zmienić, gdy strona jest otwarta. */
  function renderChoices() {
    const modes = [config.pickup && ['pickup', 'Odbiór osobisty'], config.delivery?.enabled && ['delivery', 'Dowóz']].filter(Boolean);
    const payments = config.payments.filter((p) => PAYMENT[p]);
    form.area.textContent = config.delivery?.area || 'Czy dowozimy pod Twój adres, potwierdzi obsługa.';
    const key = JSON.stringify([modes, payments]);
    if (form.choicesKey === key) return;
    form.choicesKey = key;
    if (!modes.some(([m]) => m === state.mode)) state.mode = modes[0]?.[0] ?? null;
    if (!payments.includes(state.payment)) state.payment = payments[0] ?? null;
    form.modes.replaceChildren(modes.length > 1 ? choice('mode', 'Jak odbierasz?', modes) : h('p', { class: 'or-label', text: modes[0]?.[1] ?? '' }));
    form.payments.replaceChildren(payments.length > 1 ? choice('payment', 'Płatność przy odbiorze', payments.map((p) => [p, PAYMENT[p]])) : h('p', { class: 'or-label', text: `Płatność przy odbiorze: ${PAYMENT[payments[0]]?.toLowerCase() ?? ''}` }));
  }

  let form = null;
  function buildForm() {
    const modes = h('div', {});
    const payments = h('div', {});
    const area = h('p', { class: 'bk-hint' });
    const when = h('select', { class: 'bk-input', id: 'or-when', onchange: (e) => { state.when = e.target.value; } });

    const address = h('div', { class: 'or-address' }, [
      input('street', 'Ulica i numer domu', { autocomplete: 'address-line1', maxlength: 120 }),
      input('flat', 'Mieszkanie', { maxlength: 20, autocomplete: 'address-line2' }),
      input('city', 'Miejscowość', { autocomplete: 'address-level2', maxlength: 60, value: city }),
      input('addressNote', 'Wskazówki dla kierowcy', { maxlength: 140, placeholder: 'np. kod do klatki, piętro' }),
      area,
    ]);
    const terms = h('input', { type: 'checkbox', id: 'or-terms', 'aria-describedby': 'or-terms-error', onchange: () => { if (state.attempted) showErrors(); } });
    field.terms = { el: terms, error: h('p', { class: 'bk-hint is-alert', id: 'or-terms-error', hidden: true }) };
    const captcha = h('div', { class: 'bk-captcha' });

    form = h('form', { class: 'or-form', novalidate: true, onsubmit: send }, [
      modes,
      address,
      h('div', { class: 'or-field' }, [h('label', { class: 'or-label', for: 'or-when', text: 'Na kiedy' }), when]),
      h('div', { class: 'or-two' }, [
        input('name', 'Imię', { autocomplete: 'given-name', maxlength: 80 }),
        input('phone', 'Telefon', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: 20 }),
      ]),
      input('email', 'E-mail (nieobowiązkowo)', { type: 'email', inputmode: 'email', autocomplete: 'email', maxlength: 254 }, 'Wyślemy na niego potwierdzenie.'),
      payments,
      input('comment', 'Uwagi do zamówienia', { maxlength: 300 }),
      h('div', {}, [h('label', { class: 'bk-check' }, [terms, h('span', {}, ['Akceptuję ', h('a', { href: termsUrl, target: '_blank', text: 'regulamin zamówień' }), '.'])]), field.terms.error]),
      h('p', { class: 'bk-privacy' }, ['Dane służą tylko do obsługi zamówienia. ', h('a', { href: privacyUrl, target: '_blank', text: 'Polityka prywatności' })]),
      captcha,
      sums,
      status,
      submit,
    ]);
    Object.assign(form, { address, when, modes, payments, area });
    formSlot.append(form);
    api.mountCaptcha(captcha, {
      onToken: (t) => { state.token = t; },
      onExpire: () => { state.token = null; },
      onError: () => { state.token = null; say(['Zabezpieczenie przed robotami nie działa. Odśwież stronę albo zadzwoń: ', phoneLink(), '.']); },
    }).then((c) => { state.captcha = c; }).catch((err) => {
      console.error('Zamówienia: Turnstile', err);
      say(['Zabezpieczenie przed robotami się nie wczytało. Odśwież stronę albo zadzwoń: ', phoneLink(), '.']);
    });
  }

  const say = (content) => status.replaceChildren(...[].concat(content ?? []));

  function errors() {
    const v = (n) => field[n].el.value.trim();
    return {
      ...(state.mode === 'delivery' && { street: !v('street') ? 'Wpisz ulicę i numer domu.' : null, city: !v('city') ? 'Wpisz miejscowość.' : null }),
      name: !v('name') ? 'Wpisz imię.' : null,
      phone: !v('phone') ? 'Wpisz numer telefonu, żebyśmy mogli oddzwonić.' : !normalizePhone(v('phone')) ? 'Sprawdź numer telefonu.' : null,
      email: v('email') && !normalizeEmail(v('email')) ? 'Sprawdź adres e-mail albo zostaw puste pole.' : null,
      terms: !field.terms.el.checked ? 'Zaznacz, że akceptujesz regulamin.' : null,
    };
  }

  function showErrors() {
    const err = errors();
    for (const [name, { el, error }] of Object.entries(field)) {
      el.setAttribute('aria-invalid', String(Boolean(err[name])));
      error.hidden = !err[name];
      error.textContent = err[name] ?? '';
    }
    return Object.keys(err).find((n) => err[n]);
  }

  /** Godziny na dziś dla wybranego sposobu odbioru (dowóz trwa dłużej, więc ma swoją listę). */
  const times = () => (state.mode === 'delivery' ? config.delivery?.times : config.times) ?? [];
  const canOrderNow = () => config.open || config.times.length > 0;

  function renderWhen() {
    const values = [...(config.open ? ['asap'] : []), ...times()];
    const { when } = form;
    if ([...when.options].map((o) => o.value).join() !== values.join()) {
      when.replaceChildren(...values.map((v) => h('option', { value: v, text: v === 'asap' ? 'Jak najszybciej' : `dziś, ${v}` })));
      if (values.includes(state.when)) when.value = state.when;
    }
    state.when = when.value;
  }

  function renderCart() {
    list.replaceChildren(...lines.map((l, i) => {
      const p = priceLine(menu, l);
      const step = (d) => () => {
        const qty = l.qty + d;
        lines = qty < 1 ? lines.filter((_, j) => j !== i) : lines.map((x, j) => (j === i ? { ...x, qty: Math.min(MAX_QTY, qty) } : x));
        cartNotice = null;
        changed();
        (list.querySelectorAll('.or-line')[Math.min(i, lines.length - 1)]?.querySelector(d < 0 ? '[data-minus]' : '[data-plus]') ?? cart.querySelector('.or-close'))?.focus();
      };
      const extra = [p.sizeLabel, ...p.optionNames, l.note].filter(Boolean).join(', ');
      return h('div', { class: 'or-line' }, [
        h('div', { class: 'or-line-text' }, [h('p', { class: 'or-line-name', text: p.name }), extra && h('p', { class: 'or-line-extra', text: extra })]),
        h('div', { class: 'or-qty' }, [
          h('button', { type: 'button', class: 'or-round', 'data-minus': true, 'aria-label': `${l.qty === 1 ? 'Usuń' : 'Mniej'}: ${p.name}`, onclick: step(-1) }, '−'),
          h('span', { class: 'or-qty-n', text: String(l.qty) }),
          h('button', { type: 'button', class: 'or-round', 'data-plus': true, 'aria-label': `Więcej: ${p.name}`, disabled: l.qty >= MAX_QTY, onclick: step(1) }, '+'),
        ]),
        h('p', { class: 'or-line-total', text: formatPrice(p.total) }),
      ]);
    }));

    notice.textContent = cartNotice ?? '';
    notice.hidden = !cartNotice;
    empty.hidden = lines.length > 0;
    list.hidden = !lines.length;
    let blocked = null;
    let ready = false;
    if (lines.length) {
      if (!config || !config.enabled) {
        blocked = [configFailed ? 'Zamówienia online chwilowo nie działają. Zadzwoń, przyjmiemy je przez telefon: ' : 'Zamówienie przyjmiemy przez telefon: ', phoneLink(), '.'];
      } else if (!canOrderNow()) {
        blocked = ['Kuchnia jest teraz zamknięta. Zamówienia przyjmujemy w godzinach otwarcia.'];
      } else {
        ready = true;
        if (!form) buildForm();
        renderChoices();
        form.address.hidden = state.mode !== 'delivery';
        renderWhen();
        const t = totals(menu, lines, { mode: state.mode, delivery: config.delivery });
        sums.replaceChildren(...[
          state.mode === 'delivery' && h('p', {}, [h('span', { text: 'Dania' }), h('span', { text: formatPrice(t.subtotal) })]),
          state.mode === 'delivery' && h('p', {}, [h('span', { text: 'Dowóz' }), h('span', { text: t.feeUnknown ? 'poda obsługa' : t.fee ? formatPrice(t.fee) : 'gratis' })]),
          h('p', { class: 'or-total' }, [h('span', { text: 'Razem' }), h('span', { text: formatPrice(t.total) })]),
          t.missing > 0 && h('p', { class: 'or-missing', text: `Do dowozu brakuje ${formatPrice(t.missing)}. Najmniejsze zamówienie z dowozem to ${formatPrice(config.delivery.min_total)}.` }),
        ].filter(Boolean));
        submit.disabled = t.missing > 0;
        submit.setAttribute('aria-busy', String(state.submitting));
        submit.textContent = state.submitting ? 'Wysyłam…' : 'Zamawiam z obowiązkiem zapłaty';
      }
    }
    blockedNote.replaceChildren(...(blocked ?? []));
    blockedNote.hidden = !blocked;
    formSlot.hidden = !ready;
  }

  // Stałe miejsca: formularza nigdy nie odpinamy od strony, bo okienko Turnstile wczytałoby się od nowa i zgubiło token.
  const notice = h('p', { class: 'or-notice', role: 'status', hidden: true });
  const empty = h('p', { class: 'or-empty', text: 'Nic tu jeszcze nie ma. Wróć do karty i kliknij plus przy daniu.' });
  const blockedNote = h('p', { class: 'or-notice', hidden: true });
  const formSlot = h('div', { hidden: true });
  const body = h('div', { class: 'or-body' }, [notice, empty, list, blockedNote, formSlot]);
  cart.append(h('div', { class: 'or-head' }, [h('h2', { id: 'or-cart-title', text: 'Twoje zamówienie' }), closeButton(cart)]), body);

  function openCart() {
    renderCart();
    if (!cart.open) cart.showModal();
    // Godziny w formularzu mogły minąć, odkąd strona jest otwarta.
    refreshConfig();
  }

  let configAt = 0;
  async function refreshConfig() {
    if (Date.now() - configAt < 5 * 60 * 1000) return;
    await loadConfig();
    if (cart.open) renderCart();
  }

  /**
   * Numer próby. Ten sam dla dokładnie tego samego zamówienia, także po błędzie serwera i odświeżeniu strony:
   * baza po numerze poznaje powtórkę i nie zapisuje zamówienia drugi raz. W przeglądarce zostaje skrót, bez danych gościa.
   */
  let attempt = null;
  try { attempt = JSON.parse(sessionStorage.getItem(TRY_KEY)); } catch { /* prywatny tryb */ }
  async function requestIdFor(payload) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
    const key = [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
    if (attempt?.key !== key || !(Date.now() - attempt.at < TRY_TTL)) {
      attempt = { id: crypto.randomUUID(), key, at: Date.now() };
      try { sessionStorage.setItem(TRY_KEY, JSON.stringify(attempt)); } catch { /* prywatny tryb */ }
    }
    return attempt.id;
  }
  function forgetAttempt() {
    attempt = null;
    try { sessionStorage.removeItem(TRY_KEY); } catch { /* prywatny tryb */ }
  }

  async function send(e) {
    e.preventDefault();
    if (state.submitting) return;
    state.attempted = true;
    say(null);
    const first = showErrors();
    if (first) { field[first].el.focus(); return; }
    if (!state.token) { say('Poczekaj chwilę na sprawdzenie, że nie jesteś robotem, i kliknij jeszcze raz.'); return; }

    const v = (n) => field[n].el.value.trim();
    const ref = readRef();
    const payload = {
      mode: state.mode, when: state.when, lines, name: v('name'), phone: normalizePhone(v('phone')), email: normalizeEmail(v('email')),
      ...(state.mode === 'delivery' && { address: { street: v('street'), flat: v('flat') || null, city: v('city'), note: v('addressNote') || null } }),
      payment: state.payment, comment: v('comment') || null, expectedTotal: totals(menu, lines, { mode: state.mode, delivery: config.delivery }).total,
      acceptedRules: true, ...(ref && { ref }),
    };
    state.submitting = true;
    renderCart();
    const result = await api.submit({ requestId: await requestIdFor(payload), turnstileToken: state.token, ...payload });
    state.submitting = false;

    if (result?.ok && result.token) {
      lines = [];
      save();
      forgetAttempt();
      // Mail ani powiadomienie nie doszły do restauracji: strona zamówienia od razu poprosi o telefon.
      if (result.notified === false) try { sessionStorage.setItem('rsaas-zadzwon', result.token); } catch { /* prywatny tryb */ }
      location.href = `${statusUrl}#${result.token}`;
      return;
    }
    const code = result?.error ?? 'server';
    // Po „network” i „server” nie wiemy, czy zamówienie się zapisało, więc numer próby zostaje.
    if (!['network', 'server', 'captcha'].includes(code)) forgetAttempt();
    if (code !== 'network') { state.token = null; state.captcha?.reset(); }
    const wasDelivery = state.mode === 'delivery';
    if (['price_changed', 'unavailable', 'closed', 'disabled', 'min_total', 'invalid'].includes(code)) { configAt = 0; await refreshConfig(); }
    renderCart();
    const switched = code === 'disabled' && config?.enabled && wasDelivery !== (state.mode === 'delivery');
    say(switched ? `${wasDelivery ? 'Dowóz jest teraz wyłączony. Możesz zamówić z odbiorem osobistym.' : 'Odbiór osobisty jest teraz wyłączony. Możesz zamówić z dowozem.'}` : message(code));
  }

  function message(code) {
    switch (code) {
      case 'price_changed': return 'Ceny właśnie się zmieniły. Sprawdź nową sumę i kliknij jeszcze raz.';
      case 'unavailable': return 'Czegoś z zamówienia już dziś nie ma. Sprawdź listę i kliknij jeszcze raz.';
      case 'closed': return 'O tej godzinie nie zdążymy. Wybierz inną i kliknij jeszcze raz.';
      case 'min_total': return 'Zamówienie z dowozem jest za małe. Dołóż coś albo wybierz odbiór osobisty.';
      case 'disabled': return ['Zamówienia online są teraz wyłączone. Zadzwoń: ', phoneLink(), '.'];
      case 'limit': return ['Tego zamówienia nie przyjmiemy przez stronę: jest bardzo duże albo z tego numeru czekają już inne. Zadzwoń: ', phoneLink(), '.'];
      case 'captcha': return 'Nie udało się sprawdzić, że nie jesteś robotem. Kliknij jeszcze raz.';
      case 'invalid': return 'Sprawdź dane w formularzu i kliknij jeszcze raz.';
      case 'network': return 'Połączenie się zerwało. Kliknij jeszcze raz, zamówienie nie wyśle się podwójnie.';
      default: return ['Coś poszło nie tak i nie wiemy, czy zamówienie dotarło. Zadzwoń: ', phoneLink(), '.'];
    }
  }

  // ——— Karta ———
  root.addEventListener('click', (e) => {
    const button = e.target.closest('[data-add]');
    if (!button) return;
    const item = findItem(menu, button.dataset.add);
    if (!orderable(item)) return;
    if (item.sizes || groupsOf(menu, item).length) openItem(item);
    else add({ item: item.id, options: [], qty: 1 }, item.name);
  });

  async function loadConfig() {
    try {
      const next = await api.loadConfig();
      configFailed = false;
      configAt = Date.now();
      config = next;
      root.classList.toggle('is-closed', !config.enabled);
      if (config.menu && !sameMenu(config.menu, menu)) {
        menu = config.menu;
        root.querySelector('[data-menu]').innerHTML = menuHtml(menu, { art });   // teksty przechodzą przez escape w menu-html.js
        document.dispatchEvent(new CustomEvent('rsaas:menu', { detail: menu }));   // strona odświeża przyciski kategorii
      }
    } catch (err) {
      console.error('Zamówienia: konfiguracja', err);
      configFailed = true;
      config = null;
    }
    // Koszyk z poprzedniej wizyty i ten bieżący sprawdzamy z menu, które obowiązuje teraz.
    const cleaned = cleanCart(menu, lines.reduce((all, l) => addLine(all, l) ?? all, saved));
    saved = [];
    lines = cleaned.lines;
    if (cleaned.removed) cartNotice = 'Części dań z koszyka już nie ma, więc je usunęliśmy.';
    changed();
  }

  changed();
  loadConfig();
  return { openCart };
}
