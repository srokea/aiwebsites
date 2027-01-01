// „Pulpit”: dzisiejszy dzień na jednym ekranie. Kto przychodzi, co czeka na załatwienie, o której będzie tłok.
import { h } from './dom.js';
import { icon } from './icons.js';
import { todayInWarsaw, nowMinutes, isoWeekday, formatLongDate, formatPeople, formatReservations } from './format.js';
import { rowState, hourTiles, hourRange, listGroups } from './agenda.js';
import { tableStates, isSeated } from './floor-plan.js';
import { renderList } from './panel-agenda.js';
import { closureOnDay } from './closure-format.js';
import { hhmm } from './phone-slots.js';

const TICK_MS = 60000;

/** Liczby dnia: rezerwacje, goście, procent zajętych stolików (null, gdy to nie dziś). */
export function dayNumbers(rows, tables, { now, graceMin }) {
  const active = rows.filter((r) => r.status === 'confirmed');
  let busy = null;
  if (now !== null && tables.length) {
    const taken = [...tableStates(tables, rows, { at: now, live: true, graceMin }).values()].filter((s) => s.state === 'seated').length;
    busy = Math.round((taken / tables.length) * 100);
  }
  return { bookings: active.length, guests: active.reduce((n, r) => n + r.party_size, 0), busy };
}

export function kpis({ bookings, guests, busy }) {
  return h('dl', { class: 'pn-kpis' }, [['Rezerwacje', bookings], ['Goście', guests], ...(busy === null ? [] : [['Zajęte stoliki', `${busy}%`]])]
    .map(([label, value]) => h('div', { class: 'pn-kpi' }, [h('dt', { text: label }), h('dd', { text: String(value) })])));
}

/** Goście według godziny przyjścia. Jedna seria: minione godziny szare, reszta w kolorze restauracji. */
function hoursChart(rows, hours, now) {
  const active = rows.filter((r) => r.status === 'confirmed');
  const range = hourRange(hours ? [hours] : [], active);
  if (!range || !active.length) return h('p', { class: 'pn-empty', text: 'Nie ma rezerwacji na dziś.' });
  const tiles = new Map(hourTiles(active).map((t) => [t.hour, t]));
  const max = Math.max(...[...tiles.values()].map((t) => t.guests));
  const list = Array.from({ length: range.to - range.from }, (_, i) => range.from + i);
  return h('ol', { class: 'pn-bars', 'aria-label': 'Goście według godziny przyjścia' }, list.map((hour) => {
    const t = tiles.get(hour);
    const guests = t?.guests ?? 0;
    const label = hhmm(hour * 60);
    const text = guests ? `${label}: ${formatPeople(guests)}, ${formatReservations(t.rows.length)}` : `${label}: nikt`;
    const bar = h('span', { class: 'pn-bar-fill' });
    bar.style.height = `${(guests / max) * 100}%`;
    return h('li', { class: `pn-bar-col${hour < Math.floor(now / 60) ? ' is-past' : ''}`, tabindex: '0', 'aria-label': text, 'data-tip': text }, [
      h('span', { class: 'pn-bar-track', 'aria-hidden': 'true' }, [guests ? h('small', { text: String(guests) }) : null, bar]),
      h('span', { class: 'pn-bar-hour', 'aria-hidden': 'true', text: String(hour % 24) }),
    ]);
  }));
}

export function homeView({ api, body, settings, tables, v10, setHash, onStop, open, showDay }, { reservations }) {
  setHash({ widok: 'pulpit' });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
  const stage = h('div');
  body.replaceChildren(status, stage);
  const opened = new Set();
  let data = null;
  let stopped = false;
  let seq = 0;
  let timer = null;

  async function load() {
    const s = ++seq;
    const date = todayInWarsaw();
    try {
      const [rows, hours, closures, waiting, inquiries] = await Promise.all([
        api.dayReservations(date), api.openingHours(), api.closures(date), v10 ? api.waitlist(date) : [], api.inquiries(),
      ]);
      if (s !== seq || stopped) return;
      data = { date, rows, closures, waiting, hours: hours.find((x) => x.weekday === isoWeekday(date)) ?? null, inquiries: inquiries.filter((q) => q.status === 'new') };
      showDay(date, rows);
      status.textContent = '';
      draw();
    } catch (err) {
      if (s !== seq || stopped) return;
      console.error('Panel: pulpit', err);
      status.textContent = 'Nie udało się wczytać dnia. Sprawdź połączenie i odśwież stronę.';
    }
  }

  const card = (title, content, cls = '') => h('section', { class: `pn-panel${cls}` }, [h('h2', { class: 'pn-panel-title', text: title }), ...[].concat(content)]);
  const todo = (ico, text, label, onclick) => h('li', {}, h('button', { type: 'button', class: 'pn-todo', onclick }, [icon(ico), h('span', { text }), h('span', { class: 'pn-todo-go', text: label })]));

  function draw() {
    if (!data || stopped) return;
    if (data.date !== todayInWarsaw()) { load(); return; }
    const focus = stage.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const now = nowMinutes();
    const { rows, closures, waiting, inquiries } = data;
    const stateOf = (r) => rowState(r, { graceMin: settings.noshow_grace_min });
    const visible = rows.filter((r) => r.status === 'confirmed');
    const g = listGroups(visible, { now, stateOf });
    const arriving = [...g.late, ...g.soon];
    const people = visible.filter((r) => isSeated(r) && stateOf(r) === 'seated').reduce((n, r) => n + r.party_size, 0);
    const jobs = [
      inquiries.length ? todo('chat', `Zapytania bez odpowiedzi: ${inquiries.length}`, 'Odpisz', () => open('zapytania')) : null,
      waiting.length ? todo('people', `Czekają na stolik: ${waiting.length}`, 'Pokaż', () => open('dzien', { view: 'lista', waiting: true })) : null,
      ...closures.map((c) => todo('ban', `Dziś zablokowane: ${closureOnDay(c, data.date)}${c.reason ? `, ${c.reason}` : ''}`, 'Zmień', () => open('blokady'))),
    ].filter(Boolean);
    stage.replaceChildren(
      h('div', { class: 'pn-homehead' }, [
        h('p', { class: 'pn-date' }, formatLongDate(data.date)),
        kpis(dayNumbers(rows, tables, { now, graceMin: settings.noshow_grace_min })),
      ]),
      h('div', { class: 'pn-home' }, [
        card('Kto przychodzi', arriving.length
          ? renderList({ rows: arriving, now, stateOf, isNew: () => false, onOpen: reservations.show, quick: reservations.quick, opened })
          : h('p', { class: 'pn-empty', text: 'W ciągu godziny nikt nie przychodzi.' })),
        h('div', { class: 'pn-homeside' }, [
          card('Do załatwienia', jobs.length ? h('ul', { class: 'pn-todos' }, jobs) : h('p', { class: 'pn-meta', text: 'Nic nie czeka.' })),
          card('O której przychodzą goście', [h('p', { class: 'pn-meta', text: people ? `Teraz na sali: ${formatPeople(people)}` : 'Teraz na sali nikogo nie ma' }), hoursChart(rows, data.hours, now)]),
        ]),
      ]),
    );
    if (focus) stage.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  const onRefresh = () => { clearTimeout(timer); timer = setTimeout(load, 60); };
  body.addEventListener('pn-refresh', onRefresh);
  const tick = setInterval(draw, TICK_MS);
  onStop(() => { stopped = true; clearInterval(tick); clearTimeout(timer); body.removeEventListener('pn-refresh', onRefresh); });
  load();
}
