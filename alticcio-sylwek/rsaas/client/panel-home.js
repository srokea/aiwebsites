// „Pulpit”: dzisiejszy dzień na jednym ekranie. Kto przychodzi, co czeka na załatwienie, o której będzie tłok.
import { h } from './dom.js';
import { icon } from './icons.js';
import { todayInWarsaw, nowMinutes, isoWeekday, dayTitle, formatPeople, formatReservations } from './format.js';
import { rowState, hourTiles, hourRange } from './agenda.js';
import { spanOf, soonMin } from './floor-plan.js';
import { renderList } from './panel-agenda.js';
import { closureOnDay } from './closure-format.js';
import { hhmm } from './phone-slots.js';

const TICK_MS = 60000;

/** Ile rezerwacji pokazać na pulpicie, gdy niedługo przyjdzie mało kto. */
const NEXT_ROWS = 6;

/** Goście z ulicy to nie rezerwacje, a obsługa nie musi ich zaznaczać: liczymy tylko to, co panel wie na pewno. */
const booked = (rows) => rows.filter((r) => r.status === 'confirmed' && r.source !== 'walk_in');

/** Liczby dnia: rezerwacje, osoby i godzina najbliższej rezerwacji (null, gdy to nie dziś albo nikt już nie przyjdzie). */
export function dayNumbers(rows, now) {
  const active = booked(rows);
  const next = now === null ? null : active.filter((r) => spanOf(r).start >= now).sort((a, b) => spanOf(a).start - spanOf(b).start)[0];
  return { bookings: active.length, guests: active.reduce((n, r) => n + r.party_size, 0), next: next?.start_time ?? null };
}

export function kpis({ bookings, guests, next }) {
  return h('dl', { class: 'pn-kpis' }, [['Rezerwacje', bookings], ['Osoby', guests], ...(next === null ? [] : [['Najbliższa', next]])]
    .map(([label, value]) => h('div', { class: 'pn-kpi' }, [h('dt', { text: label }), h('dd', { text: String(value) })])));
}

/** Goście według godziny przyjścia. Jedna seria: minione godziny szare, reszta w kolorze restauracji. */
function hoursChart(rows, hours, now) {
  const active = booked(rows);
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

export function homeView({ api, body, settings, setHash, onStop, open, showDay }, { reservations }) {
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
      const [rows, hours, closures, inquiries] = await Promise.all([
        api.dayReservations(date), api.openingHours(), api.closures(date), api.inquiries(),
      ]);
      if (s !== seq || stopped) return;
      data = { date, rows, closures, hours: hours.find((x) => x.weekday === isoWeekday(date)) ?? null, inquiries: inquiries.filter((q) => q.status === 'new') };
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
    const { rows, closures, inquiries } = data;
    const { weekday, day } = dayTitle(data.date);
    const stateOf = (r) => rowState(r, { graceMin: settings.noshow_grace_min });
    // Wszyscy, którzy powinni już być albo niedługo przyjdą, a gdy to mało, także następni.
    const waiting = booked(rows).filter((r) => ['planned', 'late'].includes(stateOf(r))).sort((a, b) => spanOf(a).start - spanOf(b).start);
    const soon = soonMin(settings);
    const near = waiting.filter((r) => spanOf(r).start - now <= soon).length;
    const arriving = waiting.slice(0, Math.max(near, NEXT_ROWS));
    const jobs = [
      inquiries.length ? todo('chat', `Zapytania bez odpowiedzi: ${inquiries.length}`, 'Odpisz', () => open('zapytania')) : null,
      ...closures.map((c) => todo('ban', `Dziś zablokowane: ${closureOnDay(c, data.date)}${c.reason ? `, ${c.reason}` : ''}`, 'Zmień', () => open('blokady'))),
    ].filter(Boolean);
    stage.replaceChildren(
      h('div', { class: 'pn-homehead' }, [
        h('p', { class: 'pn-date' }, [h('strong', { text: weekday }), `, ${day}`]),
        kpis(dayNumbers(rows, now)),
      ]),
      h('div', { class: 'pn-home' }, [
        card('Kto przychodzi', arriving.length
          ? renderList({ rows: arriving, now, soon, stateOf, isNew: () => false, onOpen: reservations.show, quick: reservations.quick, opened })
          : h('p', { class: 'pn-empty', text: 'Dziś nie ma już więcej rezerwacji.' })),
        h('div', { class: 'pn-homeside' }, [
          card('Do załatwienia', jobs.length ? h('ul', { class: 'pn-todos' }, jobs) : h('p', { class: 'pn-meta', text: 'Nic nie czeka.' })),
          card('O której przychodzą goście z rezerwacją', hoursChart(rows, data.hours, now)),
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
