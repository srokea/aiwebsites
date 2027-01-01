// Wspólne dla przeglądarki (js/booking.js) i funkcji Pages (rsaas/server/*).
const E164_RE = /^\+[1-9]\d{7,14}$/;

/** Numer w formacie E.164. Polskie 9 cyfr bez kierunkowego → +48. Zły numer → null. */
export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  // Spacje, myślniki (też „długie” z Worda), nawiasy, kropki, ukośniki i niewidzialne znaki kierunku,
  // które telefon dokleja przy kopiowaniu numeru z kontaktów.
  let p = raw.replace(/[\s\-().\/\u2010-\u2015\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^\d{9}$/.test(p)) p = '+48' + p;
  else if (/^48\d{9}$/.test(p)) p = '+' + p;   // „48600100200” bez plusa
  return E164_RE.test(p) ? p : null;
}

// Kod kraju: 1 cyfra (+1, +7), 3 cyfry dla stref, które takie mają (m.in. +380, +420, +353), reszta 2 cyfry.
const CC3_RE = /^(2(?!0|7)\d\d|3(?:5\d|7\d|8\d)|42\d|5(?:0\d|9\d)|6(?:7\d|8\d|9\d)|8(?:50|52|53|55|56|80|86)|9(?:6\d|7\d|9\d))/;

/** Numer E.164 do wyświetlenia: polski „+48 600 100 200”, zagraniczny „+380 671 234 567” (kod kraju + grupy po 3). Reszta bez zmian. */
export function prettyPhone(p) {
  const s = p ?? '';
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return s;
  const digits = s.slice(1);
  const ccLen = /^[17]/.test(digits) ? 1 : (CC3_RE.test(digits) ? 3 : 2);
  // Grupy po 3; samotna ostatnia cyfra dołącza do poprzedniej grupy (…123 4567, nie …123 456 7).
  const rest = digits.slice(ccLen).replace(/(\d{3})(?=\d{2,})/g, '$1 ');
  return `+${digits.slice(0, ccLen)} ${rest}`;
}
