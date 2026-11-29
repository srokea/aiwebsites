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
