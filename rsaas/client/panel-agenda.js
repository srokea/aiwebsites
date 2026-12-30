// Kalendarz w panelu: dzień (bloki rezerwacji na osi godzin) i tydzień (kafelek na godzinę). Samo rysowanie;
// układ liczy agenda.js, a co się dzieje po kliknięciu, decyduje panel-day.js.
import { h } from './dom.js';
import { WEEKDAYS, isoWeekday, parseDate, formatLongDate, formatPeople, formatReservations } from './format.js';
import { minutesOf } from './floor-plan.js';
import { dayBlocks, hourTiles } from './agenda.js';
import { hhmm } from './phone-slots.js';

const HOUR_PX = 60;
const WEEK_HOUR_PX = 48;
const LANE_PX = 88;          // węższy blok nie mieści imienia
const DAY_PX = 84;
const STATE_TEXT = { planned: '', late: 'spóźniają się', seated: 'siedzą', left: 'wyszli', ended: 'po czasie', cancelled: 'anulowana', no_show: 'nie przyszli' };

/** Oś godzin; `now` (minuty doby) dostaje czerwoną etykietę w miejscu linii „teraz”. */
function axis(range, now = null) {
  const total = (range.to - range.from) * 60;
  const top = (min) => `top:${((min - range.from * 60) / total) * 100}%`;
  const showNow = now !== null && now >= range.from * 60 && now <= range.to * 60;
  return h('div', { class: 'pn-ag-axis', 'aria-hidden': 'true' }, [
    ...Array.from({ length: range.to - range.from }, (_, i) => (range.from + i) * 60)
      .map((min) => (showNow && now >= min - 14 && now - min < 22 ? null : h('span', { style: top(min), text: hhmm(min) }))),
    showNow ? h('strong', { style: top(now), text: hhmm(now) }) : null,
  ]);
}

/** Zacieniony kawałek dnia: zamknięte albo blokada. */
function shade(range, from, to, text) {
  const total = (range.to - range.from) * 60;
  const a = Math.max(from - range.from * 60, 0);
  const b = Math.min(to - range.from * 60, total);
  return b <= a ? null : h('div', { class: 'pn-ag-shade', style: `top:${(a / total) * 100}%;height:${((b - a) / total) * 100}%` }, text ? h('span', { text }) : null);
}

/** Godziny zamknięcia i blokady jako cienie. hours: wiersz godzin otwarcia albo null. */
function shades(range, hours, closures, date) {
  const end = range.to * 60;
  return [
    ...(hours ? [shade(range, 0, hours.opens_min), shade(range, hours.closes_min, end)] : [shade(range, 0, end, 'zamknięte')]),
    ...closures.map((c) => shade(range, c.from_date < date ? 0 : minutesOf(c.from_time), c.to_date > date ? end : minutesOf(c.to_time), c.reason ? `blokada: ${c.reason}` : 'blokada')),
  ].filter(Boolean);
}

/**
 * Dzień. range: { from, to } w pełnych godzinach; now: minuty doby albo null (inny dzień niż dziś).
 * onOpen(r) po stuknięciu bloku, onSlot('17:30', czyPoPółnocy) po stuknięciu pustego miejsca.
 */
export function renderDay({ rows, range, hours, closures, date, now, stateOf, isNew, onOpen, onSlot }) {
  const zero = range.from * 60;
  const px = (min) => ((min - zero) * HOUR_PX) / 60;
  const blocks = dayBlocks(rows).filter((b) => b.end > zero);
  const lanes = Math.max(1, ...blocks.map((b) => b.lanes));

  const grid = h('div', { class: 'pn-ag-grid', style: `min-width:${lanes * LANE_PX}px` }, [
    ...shades(range, hours, closures, date),
    ...blocks.map(({ r, start, end, lane, lanes: n }) => {
      const state = stateOf(r);
      const top = Math.max(0, px(start));
      return h('button', {
        type: 'button', class: `pn-ag-block${isNew(r) ? ' is-new' : ''}`, 'data-state': state, 'data-id': r.id,
        style: `top:${top}px;height:${Math.max(26, px(end) - top - 2)}px;left:${(lane * 100) / n}%;width:calc(${100 / n}% - 4px)`,
        'aria-label': `${r.start_time}-${r.end_time}, ${r.guest_name}, ${formatPeople(r.party_size)}, stolik ${r.table_label}${STATE_TEXT[state] ? `, ${STATE_TEXT[state]}` : ''}`,
        onclick: () => onOpen(r),
      }, [
        h('span', { class: 'pn-ag-name', text: r.guest_name }),
        h('span', { class: 'pn-ag-meta' }, [h('span', { text: `${r.start_time} · ${r.party_size} os.` }), ' ', h('span', { text: `st. ${r.table_label}` })]),
        STATE_TEXT[state] ? h('span', { class: 'pn-ag-meta', text: STATE_TEXT[state] }) : r.comment ? h('span', { class: 'pn-ag-meta', text: `„${r.comment}”` }) : null,
      ]);
    }),
    now !== null && now >= zero && now <= range.to * 60 ? h('div', { class: 'pn-ag-now', style: `top:${px(now)}px`, 'aria-hidden': 'true' }) : null,
  ]);
  // Puste miejsce = nowa rezerwacja na tę godzinę. Z klawiatury to samo robi przycisk „+ Rezerwacja telefoniczna”.
  grid.addEventListener('click', (e) => {
    if (e.target.closest('.pn-ag-block')) return;
    const min = zero + ((e.clientY - grid.getBoundingClientRect().top) / HOUR_PX) * 60;
    const slot = Math.floor(min / 30) * 30;
    onSlot(hhmm(slot), slot >= 1440);
  });
  return h('div', { class: 'pn-ag', role: 'group', 'aria-label': 'Rezerwacje dnia', style: `--hour:${HOUR_PX}px;height:${(range.to - range.from) * HOUR_PX}px` }, [axis(range, now), grid]);
}

/** Tydzień. days: [{ date, rows, hours, closures }]; seats: wszystkie miejsca w lokalu (do nasycenia kafelków). */
export function renderWeek({ days, range, today, now, seats, onTile, onDay }) {
  const count = range.to - range.from;
  const load = (guests) => { const x = guests / Math.max(1, seats); return x >= 0.6 ? 3 : x >= 0.25 ? 2 : 1; };
  return h('div', { class: 'pn-ag pn-ag-week', role: 'group', 'aria-label': 'Rezerwacje tygodnia', style: `--hour:${WEEK_HOUR_PX}px` }, [
    h('div', { class: 'pn-ag-col-axis' }, [h('div', { class: 'pn-ag-dayhead', 'aria-hidden': 'true' }), h('div', { style: `position:relative;height:${count * WEEK_HOUR_PX}px` }, axis(range))]),
    ...days.map(({ date, rows, hours, closures }) => {
      const active = rows.filter((r) => r.status === 'confirmed');
      const label = formatLongDate(date);
      return h('div', { class: `pn-ag-col${date === today ? ' is-today' : ''}`, style: `min-width:${DAY_PX}px` }, [
        h('button', { type: 'button', class: 'pn-ag-dayhead', 'aria-label': `${label}: ${formatReservations(active.length)}. Pokaż dzień`, onclick: () => onDay(date) }, [
          h('span', { text: WEEKDAYS.pl[isoWeekday(date) - 1] }), h('strong', { text: String(parseDate(date).getUTCDate()) }),
        ]),
        h('div', { class: 'pn-ag-grid', style: `height:${count * WEEK_HOUR_PX}px` }, [
          ...shades(range, hours, closures, date),
          ...hourTiles(active).map((tile) => {
            const one = tile.rows.length === 1 ? tile.rows[0] : null;
            return h('button', {
              type: 'button', class: 'pn-ag-tile', 'data-load': String(load(tile.guests)), style: `top:${(tile.hour - range.from) * WEEK_HOUR_PX + 1}px;height:${WEEK_HOUR_PX - 3}px`,
              'aria-label': `${label}, ${one ? `${one.start_time} ${one.guest_name}` : `godzina ${hhmm(tile.hour * 60)}, ${formatReservations(tile.rows.length)}`}, ${formatPeople(tile.guests)}`,
              onclick: () => onTile(date, tile),
            }, one
              ? [h('span', { class: 'pn-ag-name', text: one.guest_name }), h('span', { class: 'pn-ag-meta', text: `${one.start_time} · ${one.party_size} os.` })]
              : [h('span', { class: 'pn-ag-name', text: `${tile.rows.length} rez.` }), h('span', { class: 'pn-ag-meta', text: `${tile.guests} os.` })]);
          }),
          date === today && now >= range.from * 60 && now <= range.to * 60 ? h('div', { class: 'pn-ag-now', style: `top:${((now - range.from * 60) * WEEK_HOUR_PX) / 60}px`, 'aria-hidden': 'true' }) : null,
        ]),
      ]);
    }),
  ]);
}
