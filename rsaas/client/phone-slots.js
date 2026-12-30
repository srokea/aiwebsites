// Wolne stoliki i godziny, zanim obsługa cokolwiek zapisze (rezerwacja telefoniczna, z ulicy, zmiana).
// Czysta logika bez DOM-u. To podpowiedź: podwójnej rezerwacji i tak pilnuje baza.
import { spanOf, atTable } from './floor-plan.js';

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
 */
export function daySlots(tables, rows, hours, { duration, party, notBefore = 0, ignoreId = null, joined = null }) {
  if (!hours) return [];
  const out = [];
  for (let m = hours.opens_min; m + duration <= hours.closes_min; m += STEP_MIN) {
    if (m < notBefore) continue;
    const when = { start: m, duration, ignoreId };
    const free = joined?.length
      ? Number(openTables(joined, rows, when).length === joined.length)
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
