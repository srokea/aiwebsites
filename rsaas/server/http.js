// RSaaS. Wspólne dla funkcji /api/*: odpowiedzi JSON, wczytanie ciała, Turnstile, RPC Supabase kluczem secret.

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const TOKEN_RE = /^[0-9a-f]{64}$/;
export const LANG_RE = /^(pl|en|de|uk)$/;
export const REF_RE = /^[a-z0-9_-]{1,30}$/;

export function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

// Wspólny limit czasu zapytań wychodzących: zawieszony Supabase/Turnstile nie trzyma funkcji w nieskończoność.
export const FETCH_TIMEOUT_MS = 8000;

// Znaki sterujące (poza \n i \t) i niewidzialne, np. z wklejonego tekstu wysłanego wprost do API.
// \u0000 wywala zapis w Postgresie, a „osierocony” surrogate wywala JSON w PostgREST.
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;

function wellFormed(value) {
  return typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
}

/** Imię w jednej linii: bez znaków sterujących i niewidzialnych, ciągi białych znaków → jedna spacja. */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return wellFormed(value).replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim();
}

export function optionalText(value, max) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const v = wellFormed(value).replace(CONTROL_RE, '').trim();
  if (v.length > max) return { ok: false };
  return { ok: true, value: v || null };
}

/**
 * Czyta ciało jako tekst, ale przerywa po przekroczeniu maxBytes (null) — bez ładowania całości do pamięci,
 * gdy nadawca skłamał w content-length albo wysyła chunked.
 */
async function readLimitedText(request, maxBytes) {
  if (!request.body || typeof request.body.getReader !== 'function') return request.text();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

/**
 * Wspólne sprawdzenia żądania z przeglądarki: tylko z własnej strony, JSON, limit rozmiaru.
 * Zwraca { body } albo { error: Response }.
 */
export async function readJson(request, maxBytes = 4096) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) {
    return { error: reply(403, { ok: false, error: 'forbidden' }) };
  }
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    return { error: reply(415, { ok: false, error: 'invalid' }) };
  }
  // Nagłówek content-length sprawdzamy przed wczytaniem ciała (tani odrzut dużych żądań).
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: reply(413, { ok: false, error: 'invalid' }) };
  }
  const raw = await readLimitedText(request, maxBytes);
  if (raw === null) {
    return { error: reply(413, { ok: false, error: 'invalid' }) };
  }
  if (new TextEncoder().encode(raw).length > maxBytes) {
    return { error: reply(413, { ok: false, error: 'invalid' }) };
  }
  try {
    return { body: JSON.parse(raw), origin };
  } catch {
    return { error: reply(400, { ok: false, error: 'invalid' }) };
  }
}

/**
 * Dozwolone hosty strony ze zmiennej SITE_HOST (np. „perfectsmile.pl” albo „perfectsmile.pl,www.perfectsmile.pl”).
 * Pusta lista = zmienna nieustawiona (brak ograniczenia, jak dotąd).
 */
export function siteHosts(env) {
  return String(env?.SITE_HOST ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
}

/**
 * Klucz powtórki dla Turnstile: osobny dla każdej pary próba + token. Ta sama wysyłka drugi raz nie zużywa tokenu,
 * a ponowienie po błędzie serwera przychodzi z nowym tokenem i musi dostać nowy klucz.
 */
export async function captchaKey(requestId, turnstileToken) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${requestId}:${turnstileToken}`));
  const x = [...new Uint8Array(hash).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20)}`;
}

export async function verifyTurnstile(token, ip, idempotencyKey, env) {
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  // Ponowiona wysyłka tej samej próby (np. po zerwanym połączeniu) nie zużywa tokenu drugi raz.
  if (idempotencyKey) form.append('idempotency_key', idempotencyKey);

  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) return false;
  const data = await res.json();
  if (data.success !== true) return false;
  // Gdy SITE_HOST ustawiony: token musi pochodzić z widgetu na naszej domenie (nie z pages.dev ani z cudzej strony).
  const hosts = siteHosts(env);
  if (hosts.length && !hosts.includes(String(data.hostname ?? '').toLowerCase())) return false;
  return true;
}

/** RPC kluczem secret (rola service_role). null = błąd HTTP (szczegóły w logu). */
export async function callRpc(env, name, args) {
  const key = env.SUPABASE_SECRET_KEY;
  const headers = { apikey: key, 'content-type': 'application/json' };
  // Starszy klucz service_role to JWT i musi też iść w Authorization.
  // Nowe klucze sb_secret_… nie są JWT — wystarczy apikey.
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    // Bez treści odpowiedzi: komunikat PostgREST potrafi zawierać dane gościa (np. „Key (phone)=…”).
    let code = '';
    try { code = (await res.json())?.code ?? ''; } catch { /* nie JSON */ }
    console.error(`${name} HTTP`, res.status, code);
    return null;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

/** Porównanie sekretów w stałym czasie (długość też nie wycieka przez czas). */
export async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Każda inna metoda niż POST. Bez tego Pages oddałby stronę główną z kodem 200.
export function methodNotAllowed() {
  return new Response(JSON.stringify({ ok: false, error: 'method_not_allowed' }), {
    status: 405,
    headers: { allow: 'POST', 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
