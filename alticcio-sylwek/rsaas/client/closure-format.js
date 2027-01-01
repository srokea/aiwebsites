// Blokady po ludzku: „cały dzień” zamiast „00:00 - do końca dnia”. Czyste funkcje, testy: tests/panel-format.test.mjs.
// Blokada z bazy: { from_date, from_time, to_date, to_time } — koniec jest wyłączny, więc cały dzień 24.12
// to 24.12 00:00 → 25.12 00:00.
import { addDays, formatShortDate, formatDayRange, todayInWarsaw } from './format.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Co blokada znaczy w tym jednym dniu: „cały dzień” · „12:00-16:00” · „od 18:00” · „do 14:00”. */
export function closureOnDay(c, date) {
  const from = c.from_date < date ? '00:00' : c.from_time;
  const toEnd = c.to_date > date;
  if (from === '00:00' && toEnd) return 'cały dzień';
  if (toEnd) return `od ${from}`;
  if (from === '00:00') return `do ${c.to_time}`;
  return `${from}-${c.to_time}`;
}

/** Cała blokada na liście: { title: „Czw., 24 grudnia”, when: „cały dzień” }. Rok dopisujemy, gdy kończy się w innym niż bieżący. */
export function closureRange(c, today = todayInWarsaw()) {
  const last = c.to_time === '00:00' ? addDays(c.to_date, -1) : c.to_date;
  const year = last.slice(0, 4) === today.slice(0, 4) ? '' : ` ${last.slice(0, 4)}`;
  if (last === c.from_date) return { title: cap(formatShortDate(c.from_date)) + year, when: closureOnDay(c, c.from_date) };
  const wholeDays = c.from_time === '00:00' && c.to_time === '00:00';
  return {
    title: formatDayRange(c.from_date, last) + (c.from_date.slice(0, 4) === last.slice(0, 4) ? year : ''),      // na przełomie lat oba lata już są
    when: wholeDays ? 'całe dni' : `od ${c.from_time} pierwszego dnia do ${c.to_time === '00:00' ? 'końca' : c.to_time} ostatniego`,
  };
}
