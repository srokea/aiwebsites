/**
 * RSaaS. POST /api/reserve — zapis rezerwacji stolika i mail z potwierdzeniem.
 *
 * Jedyna droga do utworzenia rezerwacji online. Klucz publiczny Supabase nie ma prawa
 * wywołać create_reservation; robi to tylko ta funkcja kluczem secret,
 * i to dopiero po weryfikacji Cloudflare Turnstile.
 *
 * Router: rsaas/server/api.js (plik strony functions/api/[[path]].js). Tutaj logika,
 * którą testy w Node wywołują z atrapą maila.
 *
 * Zmienne środowiskowe (Cloudflare Pages → Settings → Variables and Secrets; lokalnie .dev.vars):
 *   RESTAURANT_SLUG       slug restauracji tej strony (np. alticcio) — JEDYNE źródło restauracji;
 *                         z treści żądania nie bierzemy go nigdy, więc strona A nie zapisze rezerwacji u B
 *   SUPABASE_URL          https://<projekt>.supabase.co
 *   SUPABASE_SECRET_KEY   sb_secret_… (albo starszy klucz service_role — działa tak samo)
 *   TURNSTILE_SECRET_KEY  sekret widgetu Turnstile
 *   maile: patrz rsaas/server/mailer.js (Resend albo Gmail SMTP)
 *
 * Odpowiedź: { ok: true, reservation, email: 'sent'|'failed'|'skipped' }
 * albo { ok: false, error: '<kod>' }. Kody błędów obsługuje js/booking.js (errorMessage).
 */

import { normalizePhone } from '../client/phone.js';
import { normalizeEmail } from '../client/email.js';
import {
  reply, readJson, verifyTurnstile, captchaKey, callRpc, optionalText, cleanName, methodNotAllowed,
  UUID_RE, DATE_RE, TIME_RE, TOKEN_RE, LANG_RE, REF_RE,
} from './http.js';

export { normalizePhone, normalizeEmail, methodNotAllowed };

// Kody z bazy, które oznaczają „tego terminu już nie ma” — dla gościa to ta sama sytuacja.
export const UNAVAILABLE = new Set(['slot_taken', 'too_soon', 'outside_hours', 'closed', 'beyond_horizon', 'closed_online', 'blocked']);

/** Sprawdza kształt danych. Reguły terminu (godziny, horyzont, stoliki) sprawdza baza. */
export function parseInput(body) {
  if (!body || typeof body !== 'object') return null;

  const { requestId, date, time, party, duration, name, phone, email, comment, acceptedRules, turnstileToken, lang, ref } = body;

  if (typeof requestId !== 'string' || !UUID_RE.test(requestId)) return null;
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null;
  if (typeof time !== 'string' || !TIME_RE.test(time)) return null;
  if (!Number.isInteger(party) || party < 1 || party > 50) return null;
  if (!Number.isInteger(duration) || duration < 30 || duration > 480) return null;
  if (acceptedRules !== true) return null;
  if (typeof turnstileToken !== 'string' || turnstileToken.length < 10 || turnstileToken.length > 2048) return null;
  if (lang !== undefined && (typeof lang !== 'string' || !LANG_RE.test(lang))) return null;

  const guestName = cleanName(name);
  if (!guestName || guestName.length > 80) return null;

  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;

  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;

  const c = optionalText(comment, 500);
  if (!c.ok) return null;

  // Źródło (?ref= w linku) jest tylko statystyką — zły ref nie blokuje rezerwacji, po prostu go nie zapisujemy.
  const cleanRef = typeof ref === 'string' && REF_RE.test(ref.toLowerCase()) ? ref.toLowerCase() : null;

  return {
    requestId, date, time, party, duration,
    name: guestName, phone: cleanPhone, email: cleanEmail, comment: c.value,
    lang: lang ?? 'pl', ref: cleanRef,
    turnstileToken,
  };
}

/**
 * @param {{ request: Request, env: object }} context
 * `afterCreated(result)` (opcjonalne) leci po zapisie NOWEJ rezerwacji, np. powiadomienie push do obsługi. Jego błąd nic nie psuje.
 * @param {{ sendConfirmation: (env: object, mail: { to: string, lang: string, reservation: object, restaurant: { name: string, address: string, phone: string }, cancelUrl: string, cancelMinBefore: number, cancellable: boolean }) => Promise<void> }} deps
 */
export async function handleReserve({ request, env }, { sendConfirmation, afterCreated }) {
  if (!env.RESTAURANT_SLUG || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Brak zmiennych środowiskowych rezerwacji');
    return reply(500, { ok: false, error: 'server' });
  }

  const { body, origin, error } = await readJson(request);
  if (error) return error;

  const input = parseInput(body);
  if (!input) {
    return reply(400, { ok: false, error: 'invalid' });
  }

  let human = false;
  try {
    human = await verifyTurnstile(input.turnstileToken, request.headers.get('CF-Connecting-IP'), await captchaKey(input.requestId, input.turnstileToken), env);
  } catch (err) {
    console.error('Turnstile', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!human) {
    return reply(403, { ok: false, error: 'captcha' });
  }

  let result;
  try {
    result = await callRpc(env, 'create_reservation', {
      p_slug: env.RESTAURANT_SLUG,
      p_request_id: input.requestId,
      p_date: input.date,
      p_time: input.time,
      p_party: input.party,
      p_duration: input.duration,
      p_name: input.name,
      p_phone: input.phone,
      p_email: input.email,
      p_comment: input.comment,
      p_lang: input.lang,
      p_ref: input.ref,
    });
  } catch (err) {
    console.error('Supabase', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) {
    return reply(502, { ok: false, error: 'server' });
  }

  if (result.ok) {
    if (result.created === true && afterCreated) {
      try { afterCreated(result); } catch (err) { console.error('afterCreated', err?.message); }
    }
    // Mail tylko przy nowej rezerwacji. Ponowiona wysyłka (created: false) nie dubluje maila.
    let email = 'skipped';
    if (result.created === true && typeof result.cancel_token === 'string' && TOKEN_RE.test(result.cancel_token)) {
      try {
        await sendConfirmation(env, {
          to: input.email,
          lang: input.lang,
          reservation: result.reservation,
          restaurant: result.restaurant,
          cancelUrl: `${origin}/odwolaj/#${result.cancel_token}`,
          cancelMinBefore: result.cancel_min_before,
          cancellable: result.cancellable !== false,
        });
        email = 'sent';
      } catch (err) {
        // Rezerwacja jest zapisana — brak maila nie może jej cofnąć.
        console.error('Mail z potwierdzeniem', err?.message);
        email = 'failed';
      }
    }
    return reply(200, { ok: true, reservation: result.reservation, email });
  }
  if (UNAVAILABLE.has(result.error)) {
    return reply(409, { ok: false, error: result.error === 'slot_taken' ? 'slot_taken' : 'unavailable' });
  }
  if (result.error === 'limit') {
    return reply(429, { ok: false, error: 'limit' });
  }
  if (result.error === 'not_found' || result.error === 'not_configured') {
    // Zły RESTAURANT_SLUG albo restauracja bez ustawień — błąd wdrożenia, nie gościa.
    console.error('RSaaS: restauracja', env.RESTAURANT_SLUG, result.error);
    return reply(500, { ok: false, error: 'server' });
  }
  return reply(422, { ok: false, error: 'invalid' });
}
