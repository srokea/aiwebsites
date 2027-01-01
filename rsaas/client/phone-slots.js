// Wolne stoliki i godziny, zanim obsługa cokolwiek zapisze (rezerwacja telefoniczna, z ulicy, zmiana).
// Czysta logika bez DOM-u. To podpowiedź: podwójnej rezerwacji i tak pilnuje baza.
import { spanOf, atTable, SOON_MIN } from './floor-plan.js';

const STEP_MIN = 30;
export const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Stoliki wolne przez cały ten czas, bez patrzenia na liczbę miejsc (start: minuty doby). ignoreId = zmieniana rezerwacja. */
export function openTables(tables, rows, { start, duration, ignoreId = null }) {
  const end = start + duration;
  return tables.filter((t) => !rows.some((r) => {
    if (r.status !== 'confirmed' || r.id === ignoreId || !atTable(r, t)) return false;
    const span = spanOf(r);
    return span !== null && span.start < end && start < span.end;
  }));
}

/** Jak wyżej, ale tylko stoliki, przy których grupa się zmieści. */
export const freeTables = (tables, rows, { party, ...when }) => openTables(tables, rows, when).filter((t) => t.seats >= party);

/**
 * Godziny do pokazania: [{ time: '17:00', free: 3 }]. free = liczba wolnych stolików (0 = zajęte).
 * hours: wiersz godzin otwarcia tego dnia { opens_min, closes_min } albo null (zamknięte).
 * notBefore: minuty doby, przed którymi nie proponujemy (dzisiaj: teraz).
 * joined: wybrane, zsunięte stoliki — liczą się tylko wszystkie razem.
 * together: grupa większa niż każdy stolik — godzina jest wolna, gdy wolne stoliki mają razem dość miejsc.
 */
export function daySlots(tables, rows, hours, { duration, party, notBefore = 0, ignoreId = null, joined = null, together = false }) {
  if (!hours) return [];
  const out = [];
  for (let m = hours.opens_min; m + duration <= hours.closes_min; m += STEP_MIN) {
    if (m < notBefore) continue;
    const when = { start: m, duration, ignoreId };
    const free = joined?.length
      ? Number(openTables(joined, rows, when).length === joined.length)
      : together ? Number(openTables(tables, rows, when).reduce((sum, t) => sum + t.seats, 0) >= party)
        : freeTables(tables, rows, { ...when, party }).length;
    out.push({ time: hhmm(m), free });
  }
  return out;
}

/** Do kiedy stolik jest wolny od chwili `at`: 'GG:MM' najbliższej rezerwacji albo null (do końca dnia). Zajęty teraz → undefined. */
export function freeUntil(table, rows, at) {
  let next = null;
  for (const r of rows) {
    if (r.status !== 'confirmed' || r.left_at || !atTable(r, table)) continue;
    const span = spanOf(r);
    if (!span || span.end <= at) continue;
    if (span.start <= at) return undefined;
    if (next === null || span.start < next) next = span.start;
  }
  return next === null ? null : hhmm(next);
}

const SHORTEST_SEAT = 15;
/**
 * Ktoś siada od zaraz: { minutes, end: 'GG:MM', next } na pełny czas albo do następnej rezerwacji. null = zajęty albo zaraz będzie.
 * next: godzina rezerwacji, która jest za mniej niż `soon` minut (stolik już na nią czeka) albo skraca pobyt; inaczej null.
 */
export function seatSlot(table, rows, { now, duration, soon = SOON_MIN }) {
  const until = freeUntil(table, rows, now);
  if (until === undefined) return null;
  let minutes = duration;
  let next = null;
  if (until) {
    const [hh, mm] = until.split(':').map(Number);
    const gap = (hh * 60 + mm - (now % 1440) + 1440) % 1440;
    if (gap <= duration) minutes = Math.floor((gap - 1) / 5) * 5;       // minuta zapasu: zanim obsługa kliknie, zegar może przeskoczyć
    if (gap <= Math.max(duration, soon)) next = until;
  }
  return minutes < SHORTEST_SEAT ? null : { minutes, end: hhmm(now + minutes), next };
}

/**
 * Stoliki dla kogoś z ulicy: [{ table, minutes, end, next }]. Najpierw dopasowane wielkością, potem za duże (lepiej trzymać je dla
 * większych grup), na końcu te, które czekają na rezerwację (next): gości nie da się wyprosić, więc to ostateczność.
 */
export function seatOptions(tables, rows, { party, ...when }) {
  const rank = (x) => (x.next ? 2 : x.table.seats > party + 2 ? 1 : 0);
  return tables.filter((t) => t.seats >= party)
    .map((table) => ({ table, ...seatSlot(table, rows, when) }))
    .filter((x) => x.minutes)
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.minutes - a.minutes : 0) || a.table.seats - b.table.seats);
}

/**
 * Gość z ulicy, a na cały czas nic nie ma. Co mu powiedzieć:
 *   partial: stolik wolny od teraz, ale krócej: { table, until: 'GG:MM', minutes } (najdłużej wolny, co najmniej 20 min)
 *   next:    pierwszy stolik, który się zwolni na cały czas: { table, time: 'GG:MM' }, do trzech godzin naprzód i przed zamknięciem (closes, minuty doby)
 */
export function walkInOptions(tables, rows, { now, party, duration, closes = Infinity }) {
  const last = Math.min(now + 180, closes - duration);     // nie proponujemy godziny, po której lokal zamyka się za wcześnie
  const fit = tables.filter((t) => t.seats >= party);
  let partial = null;
  for (const table of fit) {
    const until = freeUntil(table, rows, now);
    if (!until) continue;
    const [hh, mm] = until.split(':').map(Number);
    const minutes = (hh * 60 + mm - (now % 1440) + 1440) % 1440;
    if (minutes >= 20 && minutes < duration && minutes > (partial?.minutes ?? 0)) partial = { table, until, minutes };
  }
  const first = Math.ceil((now + 1) / 5) * 5;
  for (let start = first; start <= last; start += 5) {
    const table = openTables(fit, rows, { start, duration })[0];
    if (table) return { partial, next: { table, time: hhmm(start) } };
  }
  return { partial, next: null };
}
