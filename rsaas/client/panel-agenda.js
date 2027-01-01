// Widoki rezerwacji w panelu: dzień (siatka ze stolikami w wierszach albo lista) i tydzień (kafelek na godzinę). Samo rysowanie;
// układ liczy agenda.js, a co się dzieje po kliknięciu, decyduje panel-day.js.
import { h } from './dom.js';
import { WEEKDAYS, isoWeekday, parseDate, formatLongDate, formatPeople, formatReservations, lateText } from './format.js';
import { minutesOf, spanOf, atTable, stayText } from './floor-plan.js';
import { hourTiles, tableRows, slotAt, listGroups } from './agenda.js';
import { hhmm } from './phone-slots.js';

const WEEK_HOUR_PX = 48;
const DAY_PX = 100;
const ROW_PX = 50;           // wiersz stolika: dwie linijki tekstu i łatwo trafić palcem
const ROOM_PX = 30;          // pasek z nazwą sali
const COL_PX = 92;           // najwęższa godzina; gdy napisy na blokach się nie mieszczą, godziny są szersze (hourPx)
const COL_MAX_PX = 180;      // dla krótkich wizyt, żeby cały dzień nie rozjechał się na kilka ekranów
const NAME_COL_MAX_PX = 130; // bardzo długie nazwisko może się skończyć wielokropkiem, całe jest po stuknięciu
const BLOCK_PAD_PX = 26;     // ramka, odstępy bloku i odrobina zapasu
const STATE_TEXT = { planned: '', late: 'powinni już być', seated: 'siedzą', left: 'wyszli', ended: 'zakończona', cancelled: 'anulowana', no_show: 'nie przyszli' };

/** Oś godzin tygodnia. */
function axis(range) {
  const count = range.to - range.from;
  return h('div', { class: 'pn-ag-axis', 'aria-hidden': 'true' }, Array.from({ length: count }, (_, i) => h('span', { style: `top:${(i / count) * 100}%`, text: hhmm((range.from + i) * 60) })));
}

/** Godziny zamknięcia i blokady: [{ from, to, text }] w minutach doby, przycięte do rysowanych godzin. hours: wiersz godzin otwarcia albo null. */
function closedSpans(range, hours, closures, date) {
  const zero = range.from * 60;
  const end = range.to * 60;
  return [
    ...(hours ? [{ from: zero, to: hours.opens_min }, { from: hours.closes_min, to: end }] : [{ from: zero, to: end, text: 'zamknięte' }]),
    ...closures.map((c) => ({ from: c.from_date < date ? zero : minutesOf(c.from_time), to: c.to_date > date ? end : minutesOf(c.to_time), text: c.reason ? `blokada: ${c.reason}` : 'blokada' })),
  ].map((x) => ({ ...x, from: Math.max(x.from, zero), to: Math.min(x.to, end) })).filter((x) => x.to > x.from);
}

/** Cień na siatce: w dniu leży wzdłuż godzin w prawo, w tygodniu w dół. */
const shades = (range, hours, closures, date, sideways) => closedSpans(range, hours, closures, date).map(({ from, to, text }) => {
  const total = (range.to - range.from) * 60;
  const start = `${((from - range.from * 60) / total) * 100}%`;
  const size = `${((to - from) / total) * 100}%`;
  return h('div', { class: `pn-ag-shade${sideways ? ' pn-tt-shade' : ''}`, style: sideways ? `left:${start};width:${size}` : `top:${start};height:${size}` }, text ? h('span', { text }) : null);
});

/** Szerokość napisu w pikselach (size w rem). Bez przeglądarki (testy) liczymy z liczby znaków. */
let pen;
function textPx(text, size, weight) {
  pen ??= globalThis.document?.createElement?.('canvas')?.getContext?.('2d') ?? null;
  if (!pen) return text.length * size * 9;
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  pen.font = `${weight} ${size * root}px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width;
}

/** Ile pikseli ma mieć godzina, żeby napisy na blokach były całe. items: [{ name, meta, minutes }]. */
function hourPx(items) {
  const perHour = (px, minutes, max) => Math.min(max, ((px + BLOCK_PAD_PX) * 60) / minutes);
  return Math.ceil(Math.max(COL_PX, ...items.map(({ name, meta, minutes }) => Math.max(
    perHour(textPx(meta, 0.84, 700), minutes, COL_MAX_PX),
    perHour(textPx(name, 0.92, 650), minutes, NAME_COL_MAX_PX),
  ))));
}

/** Kolor jak na planie sali: żółty tylko dla tych, którzy niedługo przyjdą (soon = ile minut przed). */
const isSoon = (r, state, now, soon) => now !== null && state === 'planned' && spanOf(r).start - now <= soon;

const blockLabel = (r, state) => `${stayText(r)}, ${r.guest_name}, ${formatPeople(r.party_size)}, stolik ${r.table_label}${STATE_TEXT[state] ? `, ${STATE_TEXT[state]}` : ''}`;

/**
 * Siatka dnia: każdy stolik ma swój wiersz, godziny idą z lewej do prawej, sale są pod sobą.
 * range: { from, to } w pełnych godzinach; now: minuty doby albo null (inny dzień niż dziś). onOpen(r) po stuknięciu bloku,
 * onSlot('17:30', czyPoPółnocy, stolik) po stuknięciu pustego miejsca (stolik null = usunięty z sali).
 */
export function renderTables({ rows, tables, range, hours, closures, date, now, soon, stateOf, isNew, onOpen, onSlot }) {
  const zero = range.from * 60;
  const count = range.to - range.from;
  const total = count * 60;
  const hoursRow = () => Array.from({ length: count }, (_, i) => zero + i * 60).map((min) => h('span', { style: `left:${pct(min)}%`, text: hhmm(min) }));
  const pct = (min) => (Math.min(Math.max(min - zero, 0), total) / total) * 100;
  const lines = tableRows(tables, rows);
  const manyRooms = new Set(lines.map((l) => l.room)).size > 1;

  let y = 0;
  let room;
  const heads = [];
  const stripes = [];
  const blocks = [];
  const texts = [];
  for (const line of lines) {
    if (manyRooms && line.room !== room) {
      room = line.room;
      heads.push(h('div', { class: 'pn-tt-room', style: `top:${y}px;height:${ROOM_PX}px` }, h('strong', { text: room ?? 'Inne' })));
      // Każda następna sala ma na pasku godziny jeszcze raz, żeby nie szukać ich na samej górze.
      stripes.push(h('div', { class: 'pn-tt-gap', 'aria-hidden': 'true', style: `top:${y}px;height:${ROOM_PX}px` }, y > 0 ? hoursRow() : []));
      y += ROOM_PX;
    }
    const height = line.lanes * ROW_PX;
    heads.push(h('div', { class: 'pn-tt-head', style: `top:${y}px;height:${height}px` }, [
      h('strong', { text: line.label }), line.table ? h('span', { text: `${line.table.seats} os.` }) : null,
    ]));
    const stripe = h('div', { class: 'pn-tt-row', style: `top:${y}px;height:${height}px` });
    // Puste miejsce = nowa rezerwacja na ten stolik i godzinę. Z klawiatury to samo robi przycisk „+ Nowa rezerwacja”.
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
      const info = state === 'no_show' ? STATE_TEXT.no_show : `${r.party_size} os.`;
      const joinedText = span === 1 && joined ? ` · razem ${r.table_label}` : '';      // zsunięte stoliki podpisujemy zawsze: rozdzielone wyglądałyby jak dwie osobne rezerwacje
      const late = state === 'late' ? lateText(now - start) : '';
      texts.push({ name: r.guest_name, meta: `${late || r.start_time} · ${info}${joinedText}`, minutes: Math.min(end, zero + total) - Math.max(start, zero) });
      blocks.push(h('button', {
        type: 'button', class: `pn-ag-block pn-tt-block${isNew(r) ? ' is-new' : ''}`, 'data-state': isSoon(r, state, now, soon) ? 'soon' : state, 'data-id': r.id, 'data-open': r.source === 'walk_in' && state === 'seated', title: `${r.guest_name}, ${stayText(r)}`,
        style: `top:${y + lane * ROW_PX}px;height:${span * ROW_PX - 7}px;left:${left}%;width:calc(${pct(end) - left}% - 4px)`,
        'aria-label': blockLabel(r, state), onclick: () => onOpen(r),
      }, [
        h('span', { class: 'pn-ag-name', text: r.guest_name }),
        h('span', { class: 'pn-ag-meta' }, [
          late ? h('b', { class: 'pn-late', text: late }) : r.start_time,
          ` · ${info}${joinedText}`,
        ]),
        span > 1 ? h('span', { class: 'pn-ag-meta', text: `stoliki ${r.table_label}` }) : null,
      ]));
    }
    y += height;
  }

  const showNow = now !== null && now >= zero && now <= zero + total;
  const width = `min-width:${count * hourPx(texts)}px;--col:${100 / count}%`;
  const head = h('div', { class: `pn-tt-top${showNow ? ' has-now' : ''}`, 'aria-hidden': 'true' }, [
    h('div', { class: 'pn-tt-corner', text: 'Stolik' }),
    h('div', { class: 'pn-tt-hours', style: width }, [
      ...hoursRow(),
      showNow ? h('strong', { style: `left:clamp(24px, ${pct(now)}%, calc(100% - 24px))`, text: hhmm(now) }) : null,
    ]),
  ]);
  const grid = h('div', { class: 'pn-ag', role: 'group', 'aria-label': 'Rezerwacje dnia według stolików' }, [
    h('div', { class: 'pn-tt-side', style: `height:${y}px` }, heads),
    h('div', { class: 'pn-tt-grid', style: `${width};height:${y}px` }, [
      ...stripes,
      ...shades(range, hours, closures, date, true),
      showNow ? h('div', { class: 'pn-tt-now', style: `left:${pct(now)}%`, 'aria-hidden': 'true' }) : null,
      ...blocks,
    ]),
  ]);
  // Godziny przyklejają się do góry ekranu, więc nie mogą leżeć w przewijanej ramce: przesuwamy je razem z nią.
  grid.addEventListener('scroll', () => { head.scrollLeft = grid.scrollLeft; });
  const colors = now === null ? [] : [['seated', 'siedzą'], ['soon', 'niedługo przyjdą'], ['planned', 'później']];
  return h('div', { class: 'pn-tt' }, [head, grid, h('p', { class: 'pn-tt-note' }, [
    ...colors.map(([state, text]) => h('span', { class: 'pn-tt-key' }, [h('i', { class: 'pn-ag-block', 'data-state': state, 'aria-hidden': 'true' }), text])),
    h('span', { text: now === null ? 'Kliknij puste miejsce, żeby dodać rezerwację.' : 'Kliknij puste miejsce: na teraz wpiszesz gościa, na później rezerwację.' }),
  ])]);
}

const formatTables = (n) => `${n} ${n === 1 ? 'stolik' : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'stoliki' : 'stolików'}`;

/**
 * Dzień jako lista. quick(r) → przyciski („Przyszli”, „Nie przyszli”, „Goście wyszli”) albo null; opened: Set z nazwami rozwiniętych grup,
 * trzyma go panel-day.js, bo lista rysuje się od nowa co minutę.
 */
export function renderList({ rows, now, soon, stateOf, isNew, onOpen, quick, opened }) {
  const g = listGroups(rows, { now, stateOf, soon });
  const guests = (list) => list.reduce((sum, r) => sum + r.party_size, 0);
  const item = (r, withQuick) => {
    const state = stateOf(r);
    return h('li', { class: `pn-li${isNew(r) ? ' is-new' : ''}`, 'data-state': state }, [
      h('button', { type: 'button', class: 'pn-li-main', 'data-id': r.id, onclick: () => onOpen(r) }, [
        h('strong', { class: 'pn-li-time', text: state !== 'seated' ? r.start_time : r.source === 'walk_in' ? stayText(r) : `do ${r.end_time}` }),
        h('span', { class: 'pn-li-who' }, [
          h('span', { class: 'pn-li-name', text: r.guest_name }),
          h('span', { class: 'pn-meta' }, [`${r.party_size} os. · st. ${r.table_label}${r.eta_min && state === 'planned' ? ` · będą ok. ${hhmm(minutesOf(r.start_time) + r.eta_min)}` : ''}${state === 'no_show' ? ` · ${STATE_TEXT.no_show}` : ''}`, state === 'late' ? h('b', { class: 'pn-late', text: ` · ${lateText(now - spanOf(r).start)}` }) : null]),
          r.comment ? h('span', { class: 'pn-meta', text: `„${r.comment}”` }) : null,
        ]),
      ]),
      withQuick ? quick(r) : null,
    ]);
  };
  const list = (items, withQuick) => h('ul', { class: 'pn-li-list' }, items.map((r) => item(r, withQuick)));
  // Goście bez rezerwacji to nie rezerwacje: przy siedzących liczymy stoliki.
  const sum = (items) => `${items.some((r) => r.source === 'walk_in') ? formatTables(items.length) : formatReservations(items.length)} · ${formatPeople(guests(items))}`;
  const section = (title, items, { cls = '', withQuick = false } = {}) => (items.length ? h('section', { class: `pn-li-group${cls}` }, [
    h('h2', { class: 'pn-li-title' }, [h('span', { text: title }), h('span', { class: 'pn-meta', text: sum(items) })]), list(items, withQuick),
  ]) : null);
  const folded = (id, title, items, withQuick) => (items.length ? h('details', {
    class: `pn-li-group is-${id}`, open: opened.has(id), ontoggle: (e) => { if (e.currentTarget.open) opened.add(id); else opened.delete(id); },
  }, [h('summary', { class: 'pn-li-title', 'data-focus': `group:${id}` }, [h('span', { text: title }), h('span', { class: 'pn-meta', text: sum(items) })]), list(items, withQuick)]) : null);
  return h('div', { class: 'pn-daylist' }, [
    section('Powinni już być', g.late, { cls: ' is-late', withQuick: true }),
    section('Niedługo przyjdą', g.soon, { cls: ' is-soon', withQuick: true }),
    folded('seated', 'Siedzą', g.seated, true),
    ...g.hours.map((x) => section(hhmm(x.hour * 60), x.rows, { cls: ' is-hour' })),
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
      const active = rows.filter((r) => r.status === 'confirmed' && r.source !== 'walk_in');
      const label = formatLongDate(date);
      const people = active.reduce((sum, r) => sum + r.party_size, 0);
      return h('div', { class: `pn-ag-col${date === today ? ' is-today' : ''}`, style: `min-width:${DAY_PX}px` }, [
        h('button', { type: 'button', class: 'pn-ag-dayhead', 'aria-label': `${label}: ${formatReservations(active.length)}, ${formatPeople(people)}. Pokaż dzień`, onclick: () => onDay(date) }, [
          h('span', { text: WEEKDAYS.pl[isoWeekday(date) - 1] }), h('strong', { text: String(parseDate(date).getUTCDate()) }),
          h('small', { text: people ? `${people} os.` : '' }),
        ]),
        h('div', { class: 'pn-ag-grid', style: `height:${count * WEEK_HOUR_PX}px` }, [
          ...shades(range, hours, closures, date, false),
          ...hourTiles(active).map((tile) => {
            const one = tile.rows.length === 1 ? tile.rows[0] : null;
            return h('button', {
              type: 'button', class: 'pn-ag-tile', 'data-load': String(load(tile.guests)), style: `top:${(tile.hour - range.from) * WEEK_HOUR_PX + 1}px;height:${WEEK_HOUR_PX - 3}px`,
              'aria-label': `${label}, ${one ? `${one.start_time} ${one.guest_name}` : `godzina ${hhmm(tile.hour * 60)}, ${formatReservations(tile.rows.length)}`}, ${formatPeople(tile.guests)}`,
              onclick: () => onTile(date, tile),
            }, one
              ? [h('span', { class: 'pn-ag-name', text: formatPeople(one.party_size) }), h('span', { class: 'pn-ag-meta', text: one.guest_name })]
              : [h('span', { class: 'pn-ag-name', text: formatPeople(tile.guests) }), h('span', { class: 'pn-ag-meta', text: formatReservations(tile.rows.length) })]);
          }),
          date === today && now >= range.from * 60 && now <= range.to * 60 ? h('div', { class: 'pn-ag-now', style: `top:${((now - range.from * 60) * WEEK_HOUR_PX) / 60}px`, 'aria-hidden': 'true' }) : null,
        ]),
      ]);
    }),
  ]);
}
