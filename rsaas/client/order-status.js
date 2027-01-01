// RSaaS. Strona /zamowienie/#token: co dzieje się z zamówieniem. Token z adresu jest jedynym „hasłem”.
// Odświeża się sama, dopóki zamówienie trwa.
import { h } from './dom.js';
import { formatPrice } from './order-logic.js';
import { RESTAURANT_PHONE, RESTAURANT_PHONE_HREF } from '../config.js';

const POLL_MS = 15000;
const FINAL = new Set(['done', 'rejected', 'cancelled']);
const TOKEN_RE = /^[0-9a-f]{64}$/;

const phoneLink = () => h('a', { class: 'st-phone', href: RESTAURANT_PHONE_HREF, text: RESTAURANT_PHONE });

/** Nagłówek i zdanie dla gościa. order.overdue: obsługa długo nie odpowiada; unseen: nie doszła do niej żadna wiadomość. */
export function statusText(order, unseen = false) {
  const delivery = order.mode === 'delivery';
  switch (order.status) {
    case 'new': return order.overdue || unseen
      ? { title: 'Jeszcze nikt nie potwierdził', text: 'Zadzwoń, żeby upewnić się, że kuchnia widzi Twoje zamówienie.', call: true }
      : { title: 'Czekamy na potwierdzenie', text: 'Obsługa zaraz sprawdzi zamówienie. Zostaw tę stronę otwartą, odświeża się sama.' };
    case 'accepted': return { title: 'Zamówienie przyjęte', text: order.eta ? (delivery ? `Będziemy około ${order.eta}.` : `Do odbioru około ${order.eta}.`) : 'Kuchnia już działa.' };
    case 'ready': return { title: delivery ? 'Gotowe, czeka na kierowcę' : 'Gotowe do odbioru', text: delivery ? 'Zaraz ruszamy.' : 'Zapraszamy po odbiór.' };
    case 'on_the_way': return { title: 'Kierowca jest w drodze', text: order.eta ? `Będziemy około ${order.eta}.` : 'Już jedziemy.' };
    case 'done': return { title: 'Zamówienie odebrane', text: 'Dziękujemy i smacznego.' };
    case 'rejected': return { title: 'Nie możemy zrealizować zamówienia', text: order.reject_reason || 'Zadzwoń, coś wymyślimy.', call: true };
    case 'cancelled': return { title: 'Zamówienie odwołane', text: 'Nic nie płacisz.' };
    default: return { title: 'Zamówienie', text: '' };
  }
}

export function mountOrderStatus(root, api, token, { homeUrl = '../' } = {}) {
  let timer = null;
  let last = '';
  // Stały obszar dla czytników ekranu: ogłasza zmianę tylko wtedy, gdy nie powstaje od nowa.
  const live = h('p', { class: 'bk-sr', role: 'status' });
  const main = h('div', {});
  root.replaceChildren(live, main);
  const card = (...children) => main.replaceChildren(h('div', { class: 'st-card' }, children));

  if (!TOKEN_RE.test(token)) {
    card(h('h1', { text: 'Nie ma takiego zamówienia' }), h('p', {}, ['Sprawdź link albo zadzwoń: ', phoneLink(), '.']));
    return;
  }

  async function load() {
    clearTimeout(timer);
    let data;
    try {
      data = await api.lookup(token);
    } catch (err) {
      console.error('Zamówienie: odczyt', err);
      if (!last) card(h('h1', { text: 'Nie udało się wczytać zamówienia' }), h('p', {}, ['Odśwież stronę za chwilę albo zadzwoń: ', phoneLink(), '.']));
      timer = setTimeout(load, POLL_MS);
      return;
    }
    if (!data?.ok) {
      card(h('h1', { text: 'Nie ma takiego zamówienia' }), h('p', {}, ['Link mógł wygasnąć. Zadzwoń: ', phoneLink(), '.']));
      return;
    }
    render(data);
    if (!FINAL.has(data.order.status)) timer = setTimeout(load, POLL_MS);
  }

  function render({ order, restaurant }) {
    let unseen = false;
    try { unseen = sessionStorage.getItem('rsaas-zadzwon') === token; } catch { /* prywatny tryb */ }
    const s = statusText(order, unseen);
    const key = JSON.stringify([order, s]);
    if (key === last) return;   // bez zmian nie ruszamy strony (czytnik ekranu nie czyta jej od nowa)
    last = key;
    const delivery = order.mode === 'delivery';
    const steps = ['new', 'accepted', delivery ? 'on_the_way' : 'ready'];
    const at = order.status === 'done' ? 3 : order.status === 'ready' && delivery ? 1 : steps.indexOf(order.status);

    const cancel = order.cancellable && h('button', { type: 'button', class: 'st-cancel', text: 'Odwołaj zamówienie', onclick: askCancel });
    card(...[
      h('p', { class: 'st-number', text: `Zamówienie nr ${order.number}` }),
      h('div', {}, [h('h1', { text: s.title }), h('p', { class: 'st-lead' }, s.call ? [`${s.text} `, phoneLink()] : s.text)]),
      at >= 0 && h('ol', { class: 'st-steps' }, ['Wysłane', 'Przyjęte', delivery ? 'W drodze' : 'Do odbioru'].map((label, i) => h('li', { class: i <= at ? 'is-done' : '', 'aria-current': i === at ? 'step' : null, text: label }))),
      h('ul', { class: 'st-lines' }, order.lines.map((l) => {
        const extra = [l.size_label, ...(l.options ?? []), l.note].filter(Boolean).join(', ');
        return h('li', {}, [h('span', {}, [h('b', { text: `${l.qty} × ${l.name}` }), extra && h('small', { text: extra })]), h('span', { text: formatPrice(l.total) })]);
      })),
      delivery && h('p', { class: 'st-row' }, [h('span', { text: 'Dowóz' }), h('span', { text: order.delivery_fee === null ? 'poda obsługa' : formatPrice(order.delivery_fee) })]),
      h('p', { class: 'st-row st-total' }, [h('span', { text: `Do zapłaty ${order.payment === 'card' ? 'kartą' : 'gotówką'}` }), h('span', { text: formatPrice(order.total) })]),
      !delivery && h('p', { class: 'st-where', text: `Odbiór: ${restaurant.name}, ${restaurant.address}` }),
      h('p', {}, ['Pytania albo zmiany? ', phoneLink()]),
      cancel,
      h('a', { class: 'st-home', href: homeUrl, text: 'Wróć na stronę' }),
    ].filter(Boolean));
    live.textContent = `${s.title}. ${s.text}`;
  }

  function askCancel(e) {
    const button = e.currentTarget;
    if (button.dataset.sure !== '1') {
      button.dataset.sure = '1';
      button.textContent = 'Na pewno odwołać? Kliknij jeszcze raz';
      return;
    }
    button.disabled = true;
    api.cancel(token).catch((err) => { console.error('Zamówienie: odwołanie', err); return null; }).then(async (res) => {
      last = '';
      await load();
      if (!res?.ok) alertCancel();
    });
  }
  function alertCancel() {
    main.append(h('p', { class: 'st-alert', role: 'alert' }, ['Nie udało się odwołać, kuchnia mogła już zacząć. Zadzwoń: ', phoneLink(), '.']));
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && last) load(); });
  load();
}
