// Rezerwacja telefoniczna: które godziny są wolne, zanim obsługa cokolwiek zapisze.
// Czysta logika bez DOM-u. To podpowiedź — podwójnej rezerwacji i tak pilnuje baza.
import { spanOf } from './floor-plan.js';

const STEP_MIN = 30;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Stoliki, przy których grupa się zmieści i które są wolne przez cały ten czas (start: minuty doby). */
export function freeTables(tables, rows, { start, duration, party }) {
  const end = start + duration;
  return tables.filter((t) => t.seats >= party && !rows.some((r) => {
    if (r.status !== 'confirmed' || r.table_label !== t.label) return false;
    const span = spanOf(r);
    return span !== null && span.start < end && start < span.end;
  }));
}

/**
 * Godziny do pokazania: [{ time: '17:00', free: 3 }]. free = liczba wolnych stolików (0 = zajęte).
 * hours: wiersz godzin otwarcia tego dnia { opens_min, closes_min } albo null (zamknięte).
 * notBefore: minuty doby, przed którymi nie proponujemy (dzisiaj: teraz).
 */
export function daySlots(tables, rows, hours, { duration, party, notBefore = 0 }) {
  if (!hours) return [];
  const out = [];
  for (let m = hours.opens_min; m + duration <= hours.closes_min; m += STEP_MIN) {
    if (m < notBefore) continue;
    out.push({ time: hhmm(m), free: freeTables(tables, rows, { start: m, duration, party }).length });
  }
  return out;
}
