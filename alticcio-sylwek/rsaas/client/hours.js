// Godziny otwarcia na stronie restauracji wczytywane z bazy (get_public_config), żeby zmiana w panelu
// zmieniała tekst na stronie. Godziny wpisane w HTML zostają jako zapas (SEO, brak JS, błąd sieci):
// przy jakimkolwiek problemie ten skrypt nic nie zmienia. Tylko odczyt, bez danych osobowych.
//
// Podmienia: komórki tabeli (tr[data-day] > td), skrót w stopce ([data-hours-short]), JSON-LD (openingHoursSpecification)
// i wysyła na document zdarzenie „rsaas:hours” z detail = week (7 × [opens, closes] | null, minuty),
// na które nasłuchuje wiersz „otwarte teraz” na stronie.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, RESTAURANT_SLUG } from '../config.js';
import { weekFromHours, rangeText, openingSpec, shortLines } from './hours-format.js';

const TIMEOUT_MS = 8000;

async function fetchHours() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_public_config`, {
    method: 'POST',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ p_slug: RESTAURANT_SLUG }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`hours: HTTP ${res.status}`);
  const data = await res.json();
  return data?.ok ? data.hours : null;
}

function applyWeek(week, lang) {
  document.querySelectorAll('tr[data-day]').forEach((row) => {
    const i = Number(row.dataset.day);
    const cell = row.querySelector('td');
    if (cell && i >= 0 && i < 7) cell.textContent = rangeText(week[i], lang);
  });

  document.querySelectorAll('[data-hours-short]').forEach((el) => {
    el.replaceChildren(...shortLines(week, lang).flatMap((line, i) => (i ? [document.createElement('br'), line] : [line])));
  });

  const ld = document.querySelector('script[type="application/ld+json"]');
  if (ld) {
    try {
      const json = JSON.parse(ld.textContent);
      json.openingHoursSpecification = openingSpec(week);
      ld.textContent = JSON.stringify(json, null, 2);
    } catch { /* nietypowy JSON-LD: zostaje, jak był */ }
  }

  document.dispatchEvent(new CustomEvent('rsaas:hours', { detail: week }));
}

try {
  const week = weekFromHours(await fetchHours());
  if (week) applyWeek(week, document.documentElement.lang || 'pl');
} catch {
  /* brak sieci / baza niedostępna: zostają godziny z HTML-a */
}
