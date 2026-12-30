// Kalendarz dnia i tygodnia w panelu: czysta logika bez DOM-u (zakres godzin, układ bloków obok siebie, kafelki tygodnia).
// Rysuje panel-agenda.js. Minuty liczone od północy; rezerwacja po północy ma koniec > 1440.
import { spanOf, isSeated, lateAfter, atTable, roomsOf, LATE_WINDOW_MIN, SOON_MIN } from './floor-plan.js';

/** Od której do której pełnej godziny rysować: godziny otwarcia rozszerzone o rezerwacje spoza nich. null = nic do pokazania. */
export function hourRange(hours, rows) {
  const spans = rows.map(spanOf).filter(Boolean);
  const from = [...hours.map((h) => h.opens_min), ...spans.map((s) => s.start)];
  const to = [...hours.map((h) => h.closes_min), ...spans.map((s) => s.end)];
  if (!from.length) return null;
  return { from: Math.floor(Math.min(...from) / 60), to: Math.ceil(Math.max(...to) / 60) };
}

/**
 * Bloki jednego dnia: [{ r, start, end, lane, lanes }]. Nachodzące na siebie stoją obok siebie (lane z lanes),
 * a osobna grupa rezerwacji znów dostaje całą szerokość.
 */
export function dayBlocks(rows) {
  const items = rows.map((r) => ({ r, ...spanOf(r) })).filter((x) => Number.isFinite(x.start))
    .sort((a, b) => a.start - b.start || b.end - a.end || String(a.r.table_label).localeCompare(String(b.r.table_label), 'pl', { numeric: true }));
  const out = [];
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const lanes = Math.max(0, ...group.map((x) => x.lane + 1));
    for (const x of group) out.push({ ...x, lanes });
    group = [];
  };
  for (const item of items) {
    if (item.start >= groupEnd) { flush(); groupEnd = -1; }
    const busy = new Set(group.filter((x) => x.end > item.start).map((x) => x.lane));
    let lane = 0;
    while (busy.has(lane)) lane++;
    group.push({ ...item, lane });
    groupEnd = Math.max(groupEnd, item.end);
  }
  flush();
  return out;
}

/** Tydzień: jeden kafelek na godzinę rozpoczęcia. [{ hour, rows, guests }] */
export function hourTiles(rows) {
  const tiles = new Map();
  for (const r of rows) {
    const span = spanOf(r);
    if (!span) continue;
    const hour = Math.floor(span.start / 60);
    if (!tiles.has(hour)) tiles.set(hour, { hour, rows: [], guests: 0 });
    const tile = tiles.get(hour);
    tile.rows.push(r);
    tile.guests += r.party_size;
  }
  return [...tiles.values()].sort((a, b) => a.hour - b.hour);
}

/** Koniec rezerwacji jako znacznik czasu (baza sprzed 0010 nie podaje ends_at). */
export function endsAt(r) {
  if (r.ends_at) return new Date(r.ends_at).getTime();
  const span = spanOf(r);
  return new Date(r.starts_at).getTime() + (span ? span.end - span.start : 0) * 60000;
}

/** Stan rezerwacji w tej chwili: 'cancelled' | 'no_show' | 'left' | 'ended' | 'seated' | 'late' | 'planned'. */
export function rowState(r, { now = Date.now(), graceMin }) {
  if (r.status !== 'confirmed') return r.status;
  if (r.left_at) return 'left';
  if (now >= endsAt(r)) return 'ended';
  if (isSeated(r)) return 'seated';
  const after = (now - new Date(r.starts_at).getTime()) / 60000;
  const wait = lateAfter(r, graceMin);
  return after >= wait && after < wait + LATE_WINDOW_MIN ? 'late' : 'planned';
}

/** Czy blokada obejmuje choć część tego dnia (koniec jest wyłączny). */
export const closureTouches = (c, date) => c.from_date <= date && (c.to_date > date || (c.to_date === date && c.to_time !== '00:00'));

/**
 * Widok „Stoliki”: jeden wiersz na stolik, w kolejności sal. [{ table, label, room, lanes, blocks: [{ r, start, end, lane, span }] }]
 * lanes > 1, gdy na stoliku coś się nakłada (np. pokazane anulowane). Zsunięte stoliki leżące pod sobą to jeden blok
 * na `span` wierszy; gdy nie sąsiadują, blok powtarza się w każdym wierszu. Rezerwacja na usuniętym stoliku dostaje własny wiersz.
 */
export function tableRows(tables, rows) {
  const ordered = roomsOf(tables).flatMap((room) => room.tables.map((table) => ({ table, label: table.label, room: room.name, rows: rows.filter((r) => atTable(r, table)) })));
  const known = new Set(ordered.flatMap((x) => x.rows));
  const orphans = new Map();
  for (const r of rows) {
    if (known.has(r)) continue;
    if (!orphans.has(r.table_label)) orphans.set(r.table_label, { table: null, label: r.table_label, room: null, rows: [] });
    orphans.get(r.table_label).rows.push(r);
  }
  const out = [...ordered, ...orphans.values()].map(({ rows: mine, ...line }) => {
    const blocks = dayBlocks(mine).map(({ lanes, ...b }) => ({ ...b, span: 1, lanes }));
    return { ...line, lanes: Math.max(1, ...blocks.map((b) => b.lanes)), blocks: blocks.map(({ lanes, ...b }) => b) };
  });
  for (let i = 0; i < out.length; i++) {
    for (const b of out[i].blocks) {
      if (out[i].lanes > 1) continue;
      for (let j = i + 1; j < out.length && out[j].lanes === 1 && out[j].room === out[i].room; j++) {
        const at = out[j].blocks.findIndex((x) => x.r === b.r);
        if (at < 0) break;
        out[j].blocks.splice(at, 1);
        b.span++;
      }
    }
  }
  return out;
}

/** Pół godziny, w którą trafiono na wierszu stolika, ale nie wcześniej niż koniec poprzedniej rezerwacji. */
export function slotAt(min, busy) {
  const before = busy.filter((b) => b.end <= min).map((b) => b.end);
  return Math.max(Math.floor(min / 30) * 30, ...before);
}

/**
 * Widok „Lista”. now = null (inny dzień) → same godziny. Każda rezerwacja jest dokładnie w jednym miejscu:
 * { cancelled, late, soon, seated, hours: [{ hour, rows, guests }], done }. Anulowane osobno i na górze: ktoś właśnie poprosił, żeby je pokazać.
 */
export function listGroups(rows, { now, stateOf }) {
  const cancelled = rows.filter((r) => r.status === 'cancelled');
  const sorted = rows.filter((r) => r.status !== 'cancelled' && spanOf(r)).sort((a, b) => spanOf(a).start - spanOf(b).start || String(a.table_label).localeCompare(String(b.table_label), 'pl', { numeric: true }));
  if (now === null) return { cancelled, late: [], soon: [], seated: [], hours: hourTiles(sorted), done: [] };
  const by = { late: [], soon: [], seated: [], later: [], done: [] };
  for (const r of sorted) {
    const state = stateOf(r);
    if (state === 'late' || state === 'seated') by[state].push(r);
    else if (state !== 'planned') by.done.push(r);
    else if (now - spanOf(r).start > LATE_WINDOW_MIN) by.late.push(r);      // nikt nic nie kliknął od godzin: to nie „zaraz przyjdą”
    else by[spanOf(r).start - now <= SOON_MIN ? 'soon' : 'later'].push(r);
  }
  by.seated.sort((a, b) => spanOf(a).end - spanOf(b).end);      // kto pierwszy zwolni stolik
  const { later, ...rest } = by;
  return { cancelled, ...rest, hours: hourTiles(later) };
}
