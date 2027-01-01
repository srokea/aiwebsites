// Wyszukiwarka u góry panelu: rezerwacje oglądanego dnia (imię, telefon, stolik) i baza gości.
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatShortDate, todayInWarsaw } from './format.js';
import { prettyPhone } from './phone.js';

const WAIT_MS = 200;
const MAX_EACH = 6;

/** Rezerwacje pasujące do tekstu. Liczba do 2 cyfr szuka stolika, dłuższa numeru telefonu. */
export function matchRows(rows, query) {
  const text = query.trim().toLocaleLowerCase('pl');
  if (!text) return [];
  const digits = /^[\d\s+]+$/.test(text) ? text.replace(/\D/g, '') : '';
  return rows.filter((r) => {
    if (r.status === 'cancelled') return false;
    if (digits.length > 2) return (r.guest_phone ?? '').includes(digits);
    if (digits) return String(r.table_label).split(' + ').includes(digits);
    return r.guest_name.toLocaleLowerCase('pl').includes(text);
  });
}

/** getDay() → { date, rows }; onReservation(r), onGuest(id) po kliknięciu wyniku. */
export function createSearch({ api, getDay, onReservation, onGuest }) {
  const input = h('input', { type: 'search', class: 'pn-search-input', placeholder: 'Szukaj gościa, telefonu, stolika', 'aria-label': 'Szukaj gościa, telefonu albo stolika', autocomplete: 'off' });
  const list = h('div', { class: 'pn-search-list', hidden: true });
  const node = h('div', { class: 'pn-search', role: 'search' }, [icon('search'), input, list]);
  let timer = null;
  let seq = 0;

  const close = () => { seq++; clearTimeout(timer); list.hidden = true; };
  const pick = (fn) => () => { close(); input.value = ''; node.dispatchEvent(new CustomEvent('pn-search-done')); fn(); };
  const row = (title, meta, fn) => h('button', { type: 'button', class: 'pn-search-row', onclick: pick(fn) }, [h('strong', { text: title }), h('span', { class: 'pn-meta', text: meta })]);

  async function find() {
    const q = input.value.trim();
    if (!q) { close(); return; }
    const s = ++seq;
    const { date, rows } = getDay();
    const found = matchRows(rows, q).slice(0, MAX_EACH);
    let guests = [];
    if (q.replace(/\s/g, '').length >= 3) {
      try { guests = (await api.guests(q)).slice(0, MAX_EACH); } catch (err) { console.error('Panel: szukanie gości', err); }
      if (s !== seq) return;
    }
    const day = date === todayInWarsaw() ? 'Dziś' : formatShortDate(date);
    list.replaceChildren(
      ...(found.length ? [h('p', { class: 'pn-search-head', text: day }), ...found.map((r) => row(r.guest_name, `${r.start_time} · ${r.party_size} os. · st. ${r.table_label}`, () => onReservation(r)))] : []),
      ...(guests.length ? [h('p', { class: 'pn-search-head', text: 'Baza gości' }), ...guests.map((g) => row(g.name, prettyPhone(g.phone), () => onGuest(g.id)))] : []),
      ...(found.length || guests.length ? [] : [h('p', { class: 'pn-search-none', text: 'Nic nie znaleziono.' })]),
    );
    list.hidden = false;
  }

  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, WAIT_MS); });
  input.addEventListener('focus', () => { if (input.value.trim()) find(); });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); input.value = ''; node.dispatchEvent(new CustomEvent('pn-search-done')); return; }
    const all = [input, ...list.querySelectorAll('.pn-search-row')];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || list.hidden) return;
    e.preventDefault();
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  });
  const onDoc = (e) => { if (!node.contains(e.target)) close(); };
  document.addEventListener('click', onDoc);
  return { node, focus: () => input.focus(), dispose() { close(); document.removeEventListener('click', onDoc); } };
}
