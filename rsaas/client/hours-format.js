// Godziny otwarcia na stronie restauracji: czyste funkcje (bez DOM-u i sieci), testy w rsaas/tests/hours.test.mjs.
// Wejście to „hours” z get_public_config: [{ weekday: 1..7 (1 = poniedziałek), opens_min, closes_min }].
// closes_min = 1440 oznacza 00:00 następnego dnia. Brak wiersza dla dnia = zamknięte.

const DAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const CLOSED_WORD = { pl: 'Zamknięte', en: 'Closed', de: 'Geschlossen', uk: 'Зачинено' };

/** "HH:MM"; 1440 → "00:00". */
export function clock(min) {
  const m = min % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Siedem pozycji (poniedziałek = 0): [opens, closes] w minutach albo null (zamknięte).
 * Zwraca null, gdy dane są puste lub niepoprawne — wtedy strona zostaje przy tekście z HTML-a.
 */
export function weekFromHours(hours) {
  if (!Array.isArray(hours) || hours.length === 0) return null;
  const week = Array(7).fill(null);
  for (const row of hours) {
    const { weekday: d, opens_min: o, closes_min: c } = row ?? {};
    if (!Number.isInteger(d) || d < 1 || d > 7) return null;
    if (!Number.isInteger(o) || !Number.isInteger(c) || o < 0 || o > 1439 || c < 1 || c > 1440 || c <= o) return null;
    week[d - 1] = [o, c];
  }
  return week;
}

/** Tekst komórki tabeli: "12:00 – 23:00" albo słowo „zamknięte” w języku strony. */
export function rangeText(entry, lang = 'pl') {
  return entry ? `${clock(entry[0])} – ${clock(entry[1])}` : (CLOSED_WORD[lang] ?? CLOSED_WORD.pl);
}

/** openingHoursSpecification: dni o tych samych godzinach razem, w kolejności tygodnia. Zamknięte dni pomijamy. */
export function openingSpec(week) {
  const groups = new Map();
  week.forEach((entry, i) => {
    if (!entry) return;
    const key = `${entry[0]}-${entry[1]}`;
    if (!groups.has(key)) groups.set(key, { days: [], entry });
    groups.get(key).days.push(DAYS_EN[i]);
  });
  return [...groups.values()].map(({ days, entry }) => ({
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: days.length === 1 ? days[0] : days,
    opens: clock(entry[0]),
    closes: clock(entry[1]),
  }));
}
