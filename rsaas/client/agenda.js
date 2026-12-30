// Kalendarz dnia i tygodnia w panelu: czysta logika bez DOM-u (zakres godzin, układ bloków obok siebie, kafelki tygodnia).
// Rysuje panel-agenda.js. Minuty liczone od północy; rezerwacja po północy ma koniec > 1440.
import { spanOf, isSeated, lateAfter, LATE_WINDOW_MIN } from './floor-plan.js';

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
