// Widoki rezerwacji w panelu: dzień (stoliki w wierszach, lista albo kalendarz) i tydzień (kafelek na godzinę). Samo rysowanie;
// układ liczy agenda.js, a co się dzieje po kliknięciu, decyduje panel-day.js.
import { h } from './dom.js';
import { WEEKDAYS, isoWeekday, parseDate, formatLongDate, formatPeople, formatReservations } from './format.js';
import { minutesOf, spanOf, atTable, SOON_MIN } from './floor-plan.js';
import { dayBlocks, hourTiles, tableRows, slotAt, listGroups } from './agenda.js';
import { hhmm } from './phone-slots.js';

const HOUR_PX = 60;
const WEEK_HOUR_PX = 48;
const LANE_PX = 88;          // węższy blok nie mieści imienia
const DAY_PX = 84;
const ROW_PX = 47;           // blok ma 44 px (trafia się palcem), reszta to odstęp
const ROOM_PX = 24;
const COL_PX = 56;           // najwęższa godzina w widoku stolików; dwie godziny mieszczą imię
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

/** Kolor jak na planie sali: mocny żółty tylko dla tych, którzy przyjdą w ciągu godziny. */
const isSoon = (r, state, now) => now !== null && state === 'planned' && spanOf(r).start - now <= SOON_MIN;

const blockLabel = (r, state) => `${r.start_time}-${r.end_time}, ${r.guest_name}, ${formatPeople(r.party_size)}, stolik ${r.table_label}${STATE_TEXT[state] ? `, ${STATE_TEXT[state]}` : ''}`;

/**
 * Dzień jako kalendarz. range: { from, to } w pełnych godzinach; now: minuty doby albo null (inny dzień niż dziś).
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
        type: 'button', class: `pn-ag-block${isNew(r) ? ' is-new' : ''}`, 'data-state': isSoon(r, state, now) ? 'soon' : state, 'data-id': r.id,
        style: `top:${top}px;height:${Math.max(26, px(end) - top - 2)}px;left:${(lane * 100) / n}%;width:calc(${100 / n}% - 4px)`,
        'aria-label': blockLabel(r, state),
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

/**
 * Dzień jako stoliki: każdy stolik ma swój wiersz, godziny idą w prawo. Parametry jak w renderDay, do tego tables;
 * onSlot dostaje też stolik, w którego wiersz stuknięto (null = stolik usunięty z sali).
 */
export function renderTables({ rows, tables, range, hours, closures, date, now, stateOf, isNew, onOpen, onSlot }) {
  const zero = range.from * 60;
  const total = (range.to - range.from) * 60;
  const pct = (min) => (Math.min(Math.max(min - zero, 0), total) / total) * 100;
  const lines = tableRows(tables, rows);
  const manyRooms = new Set(lines.map((l) => l.room)).size > 1;

  let y = 0;
  let room = null;
  const heads = [];
  const stripes = [];
  const blocks = [];
  for (const line of lines) {
    if (manyRooms && line.room !== room) {
      room = line.room;
      heads.push(h('span', { class: 'pn-tt-room', style: `top:${y}px`, text: room ?? 'Inne' }));
      stripes.push(h('div', { class: 'pn-tt-gap', style: `top:${y}px;height:${ROOM_PX}px` }));
      y += ROOM_PX;
    }
    const height = line.lanes * ROW_PX;
    heads.push(h('div', { class: 'pn-tt-head', style: `top:${y}px;height:${height}px` }, [
      h('strong', { text: line.label }), line.table ? h('span', { text: `${line.table.seats} os.` }) : null,
    ]));
    const stripe = h('div', { class: 'pn-tt-row', style: `top:${y}px;height:${height}px` });
    // Puste miejsce = nowa rezerwacja na ten stolik i godzinę. Z klawiatury to samo robi przycisk „+ Rezerwacja telefoniczna”.
    stripe.addEventListener('click', (e) => {
      const box = stripe.getBoundingClientRect();
      const slot = slotAt(zero + ((e.clientX - box.left) / box.width) * total, rows.filter((r) => r.status === 'confirmed' && (line.table ? atTable(r, line.table) : r.table_label === line.label)).map(spanOf));
      onSlot(hhmm(slot), slot >= 1440, line.table);
    });
    stripes.push(stripe);
    for (const { r, start, end, lane, span } of line.blocks) {
      if (end <= zero) continue;
      const state = stateOf(r);
      const left = pct(start);
      const joined = r.table_ids?.length > 1;
      blocks.push(h('button', {
        type: 'button', class: `pn-ag-block pn-tt-block${isNew(r) ? ' is-new' : ''}`, 'data-state': isSoon(r, state, now) ? 'soon' : state, 'data-id': r.id, title: `${r.guest_name}, ${r.start_time}-${r.end_time}`,
        style: `top:${y + lane * ROW_PX}px;height:${span * ROW_PX - 3}px;left:${left}%;width:calc(${pct(end) - left}% - 3px)`,
        'aria-label': blockLabel(r, state), onclick: () => onOpen(r),
      }, [
        h('span', { class: 'pn-ag-name', text: r.guest_name }),
        // Zsunięte stoliki podpisujemy zawsze: rozdzielone wyglądałyby jak dwie osobne rezerwacje.
        h('span', { class: 'pn-ag-meta', text: `${r.start_time} · ${state === 'no_show' ? STATE_TEXT.no_show : `${r.party_size} os.`}${span === 1 && joined ? ` · razem ${r.table_label}` : ''}` }),
        span > 1 ? h('span', { class: 'pn-ag-meta pn-tt-joined', text: `stoliki ${r.table_label}` }) : null,
      ]));
    }
    y += height;
  }

  const count = range.to - range.from;
  const showNow = now !== null && now >= zero && now <= zero + total;
  const cover = (from, to, text) => {
    const a = pct(from); const b = pct(to);
    return b <= a ? null : h('div', { class: 'pn-ag-shade pn-tt-shade', style: `left:${a}%;width:${b - a}%` }, text ? h('span', { text }) : null);
  };
  return h('div', { class: 'pn-ag pn-tt', role: 'group', 'aria-label': 'Rezerwacje dnia według stolików' }, [
    h('div', { class: 'pn-tt-side' }, [h('div', { class: 'pn-tt-corner', text: 'Stolik' }), h('div', { style: `position:relative;height:${y}px` }, heads)]),
    h('div', { class: 'pn-tt-main', style: `min-width:${count * COL_PX}px;--col:${100 / count}%` }, [
      h('div', { class: 'pn-tt-hours', 'aria-hidden': 'true' }, [
        ...Array.from({ length: count }, (_, i) => zero + i * 60)
          .map((min) => (showNow && Math.abs(now - min) < 40 ? null : h('span', { style: `left:${pct(min)}%`, text: hhmm(min) }))),
        showNow ? h('strong', { style: `left:clamp(20px, ${pct(now)}%, calc(100% - 20px))`, text: hhmm(now) }) : null,
      ]),
      h('div', { class: 'pn-tt-grid', style: `height:${y}px` }, [
        ...stripes,
        ...(hours ? [cover(zero, hours.opens_min), cover(hours.closes_min, zero + total)] : [cover(zero, zero + total, 'zamknięte')]),
        ...closures.map((c) => cover(c.from_date < date ? 0 : minutesOf(c.from_time), c.to_date > date ? zero + total : minutesOf(c.to_time), c.reason ? `blokada: ${c.reason}` : 'blokada')),
        ...blocks,
        showNow ? h('div', { class: 'pn-tt-now', style: `left:${pct(now)}%`, 'aria-hidden': 'true' }) : null,
      ]),
    ]),
  ]);
}

/**
 * Dzień jako lista. quick(r) → przycisk („Przyszli”, „Goście wyszli”) albo null; opened: Set z nazwami rozwiniętych grup,
 * trzyma go panel-day.js, bo lista rysuje się od nowa co minutę.
 */
export function renderList({ rows, now, stateOf, isNew, onOpen, quick, opened }) {
  const g = listGroups(rows, { now, stateOf });
  const guests = (list) => list.reduce((sum, r) => sum + r.party_size, 0);
  const item = (r, withQuick) => {
    const state = stateOf(r);
    return h('li', { class: `pn-li${isNew(r) ? ' is-new' : ''}`, 'data-state': state }, [
      h('button', { type: 'button', class: 'pn-li-main', 'data-id': r.id, onclick: () => onOpen(r) }, [
        h('strong', { class: 'pn-li-time', text: state === 'seated' ? `do ${r.end_time}` : r.start_time }),
        h('span', { class: 'pn-li-who' }, [
          h('span', { class: 'pn-li-name', text: r.guest_name }),
          h('span', { class: 'pn-meta', text: `${r.party_size} os. · st. ${r.table_label}${r.eta_min && state === 'planned' ? ` · będą ok. ${hhmm(minutesOf(r.start_time) + r.eta_min)}` : ''}${['left', 'ended', 'no_show'].includes(state) ? ` · ${STATE_TEXT[state]}` : ''}` }),
          r.comment ? h('span', { class: 'pn-meta', text: `„${r.comment}”` }) : null,
        ]),
      ]),
      withQuick ? quick(r) : null,
    ]);
  };
  const list = (items, withQuick) => h('ul', { class: 'pn-li-list' }, items.map((r) => item(r, withQuick)));
  const sum = (items) => `${formatReservations(items.length)} · ${formatPeople(guests(items))}`;
  const section = (title, items, { cls = '', withQuick = false } = {}) => (items.length ? h('section', { class: `pn-li-group${cls}` }, [
    h('h2', { class: 'pn-li-title' }, [h('span', { text: title }), h('span', { class: 'pn-meta', text: sum(items) })]), list(items, withQuick),
  ]) : null);
  const folded = (id, title, items, withQuick) => (items.length ? h('details', {
    class: 'pn-li-group', open: opened.has(id), ontoggle: (e) => { if (e.currentTarget.open) opened.add(id); else opened.delete(id); },
  }, [h('summary', { class: 'pn-li-title', 'data-focus': `group:${id}` }, [h('span', { text: title }), h('span', { class: 'pn-meta', text: sum(items) })]), list(items, withQuick)]) : null);
  return h('div', { class: 'pn-daylist' }, [
    section('Spóźniają się', g.late, { cls: ' is-late', withQuick: true }),
    section('Zaraz przyjdą', g.soon, { withQuick: true }),
    folded('seated', 'Siedzą', g.seated, true),
    ...g.hours.map((x) => section(hhmm(x.hour * 60), x.rows)),
    folded('done', 'Zakończone', g.done, false),
  ]);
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
      const people = active.reduce((sum, r) => sum + r.party_size, 0);
      return h('div', { class: `pn-ag-col${date === today ? ' is-today' : ''}`, style: `min-width:${DAY_PX}px` }, [
        h('button', { type: 'button', class: 'pn-ag-dayhead', 'aria-label': `${label}: ${formatReservations(active.length)}, ${formatPeople(people)}. Pokaż dzień`, onclick: () => onDay(date) }, [
          h('span', { text: WEEKDAYS.pl[isoWeekday(date) - 1] }), h('strong', { text: String(parseDate(date).getUTCDate()) }),
          h('small', { text: people ? `${people} os.` : '' }),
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
