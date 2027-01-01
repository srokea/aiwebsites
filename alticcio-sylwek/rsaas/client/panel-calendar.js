// Kalendarz panelu: miesiąc z dużymi dniami i skrótami „Dziś”, „Jutro”, „Sobota”. Zamiast systemowego okienka z datą,
// które na każdym urządzeniu wygląda inaczej i nie pokazuje, kiedy lokal jest zamknięty.
import { h } from './dom.js';
import { icon } from './icons.js';
import { todayInWarsaw, addDays, isoWeekday, parseDate, toIso, formatMonth, formatLongDate, WEEKDAYS } from './format.js';

const short = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** „Dziś, 1 sty” · „Jutro, 2 sty” · „Pon., 11 sty” (rok tylko inny niż bieżący): mieści się w połowie telefonu. */
export function shortDay(iso, today = todayInWarsaw()) {
  const date = parseDate(iso);
  const near = iso === today ? 'Dziś' : iso === addDays(today, 1) ? 'Jutro' : null;
  const text = near ? `${near}, ${dayMonth.format(date)}` : short.format(date);
  return `${text[0].toUpperCase()}${text.slice(1)}${iso.slice(0, 4) === today.slice(0, 4) || near ? '' : ` ${iso.slice(0, 4)}`}`;
}

/** Skróty nad miesiącem: dziś, jutro i najbliższa sobota, jeśli nie jest jednym z nich. */
export function shortcuts(today) {
  const saturday = addDays(today, 6 - isoWeekday(today) + (isoWeekday(today) === 7 ? 7 : 0));
  return [['Dziś', today], ['Jutro', addDays(today, 1)], ...(saturday > addDays(today, 1) ? [['Sobota', saturday]] : [])];
}

/** Dni miesiąca do narysowania: null = puste pole przed pierwszym. month: 'RRRR-MM'. */
export function monthCells(month) {
  const first = `${month}-01`;
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return [...Array(isoWeekday(first) - 1).fill(null), ...Array.from({ length: count }, (_, i) => addDays(first, i))];
}

const shiftMonth = (month, by) => toIso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1))).slice(0, 7);

/** getValue() → wybrany dzień; getMin() → najwcześniejszy dzień albo ''; isClosed(iso) → lokal zamknięty (dzień szary, ale da się wybrać). */
export function createCalendar({ getValue, getMin = () => '', isClosed = () => false, onPick }) {
  let month = todayInWarsaw().slice(0, 7);
  const title = h('strong', { 'aria-live': 'polite' });
  const arrow = (by, label, ico) => h('button', { type: 'button', class: 'pn-icon-btn', 'aria-label': label, onclick: () => { month = shiftMonth(month, by); draw(); } }, icon(ico));
  const prev = arrow(-1, 'Poprzedni miesiąc', 'left');
  const quick = h('div', { class: 'pn-month-quick' });
  const days = h('div', { class: 'pn-month-days' });
  const node = h('div', { class: 'pn-month', role: 'group', 'aria-label': 'Kalendarz' }, [
    quick,
    h('div', { class: 'pn-month-head' }, [prev, title, arrow(1, 'Następny miesiąc', 'right')]),
    h('div', { class: 'pn-month-names', 'aria-hidden': 'true' }, WEEKDAYS.pl.map((d) => h('span', { text: d }))),
    days,
  ]);

  function draw(focus = null) {
    const today = todayInWarsaw();
    const value = getValue();
    const min = getMin();
    title.textContent = formatMonth(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 'pl');
    prev.disabled = Boolean(min) && month <= min.slice(0, 7);
    quick.replaceChildren(...shortcuts(today).filter(([, iso]) => iso >= min).map(([text, iso]) => h('button', { type: 'button', class: 'pn-mini', text, 'aria-pressed': String(iso === value), onclick: () => onPick(iso) })));
    const cells = monthCells(month);
    const roving = [focus, value, today].find((d) => d && d >= min && cells.includes(d)) ?? cells.find((d) => d && d >= min);
    days.replaceChildren(...cells.map((iso) => {
      if (!iso) return h('span', { 'aria-hidden': 'true' });
      const closed = isClosed(iso);
      return h('button', {
        type: 'button', class: `pn-month-day${iso === today ? ' is-today' : ''}${closed ? ' is-closed' : ''}`, 'data-date': iso, text: String(Number(iso.slice(8))),
        'aria-pressed': String(iso === value), 'aria-label': `${formatLongDate(iso)}${iso === today ? ', dziś' : ''}${closed ? ', zamknięte' : ''}`, title: closed ? 'Zamknięte' : null,
        disabled: iso < min, tabindex: iso === roving ? '0' : '-1', onclick: () => onPick(iso),
      });
    }));
    if (focus) days.querySelector(`[data-date="${focus}"]`)?.focus();
  }

  days.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const from = e.target.dataset?.date;
    if (!step || !from) return;
    e.preventDefault();
    const to = addDays(from, step);
    if (to < getMin()) return;
    month = to.slice(0, 7);
    draw(to);
  });

  return {
    node, draw,
    /** Otwarcie: zawsze na miesiącu wybranego dnia. */
    show(focus = true) { month = (getValue() || todayInWarsaw()).slice(0, 7); draw(focus ? getValue() || todayInWarsaw() : null); },
  };
}

/**
 * Pole „Dzień” w formularzu: przycisk z datą, a pod nim rozwija się kalendarz. Od zewnątrz zachowuje się jak <input type="date">
 * (value, min, disabled, zdarzenie change), więc formularze nie muszą o nim nic wiedzieć.
 * calendar: osobny element, żeby formularz mógł go położyć na całą szerokość.
 */
export function dateField(label, { value, min = '', isClosed }) {
  let current = value;
  let lowest = min;
  const text = h('span');
  const button = h('button', { type: 'button', class: 'pn-input pn-datebtn', 'aria-expanded': 'false', onclick: () => toggle(calendar.hidden) }, [text, icon('book', 18)]);
  const month = createCalendar({
    getValue: () => current, getMin: () => lowest, isClosed,
    onPick: (iso) => { const changed = iso !== current; input.value = iso; toggle(false); button.focus(); if (changed) button.dispatchEvent(new Event('change', { bubbles: true })); },
  });
  const calendar = h('div', { class: 'pn-datebox', hidden: true }, month.node);

  function toggle(open) {
    calendar.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) { month.show(); calendar.scrollIntoView({ block: 'nearest' }); }
  }
  calendar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggle(false); button.focus(); } });

  const input = {
    get value() { return current; },
    set value(next) { current = next; text.textContent = shortDay(next); button.setAttribute('aria-label', `${label}: ${formatLongDate(next)}. Zmień`); },
    set min(next) { lowest = next; },
    set disabled(on) { button.disabled = on; },
    addEventListener: (...args) => button.addEventListener(...args),
    focus: (opts) => button.focus(opts),
  };
  input.value = value;
  return { input, calendar, redraw: () => { if (!calendar.hidden) month.draw(); }, node: h('div', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), button]) };
}
