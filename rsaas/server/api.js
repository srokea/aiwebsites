/**
 * RSaaS. Wszystkie funkcje /api/* strony restauracji. Plik strony functions/api/[[path]].js
 * podaje tylko to, co jej własne: wygląd maili (brand) i gniazda TCP (cloudflare:sockets, dla SMTP).
 *
 *   POST /api/reserve       rezerwacja online (Turnstile)                         → reserve-handler.js
 *   POST /api/change        zmiana terminu przez gościa (token z maila)             + mail z nowym terminem i .ics
 *   POST /api/inquiry       zapytanie o grupę / lokal na wyłączność (Turnstile)     + mail do restauracji i do gościa
 *   POST /api/confirm-mail  potwierdzenie rezerwacji dodanej w panelu z e-mailem    (token zna tylko obsługa)
 *   POST /api/staff-mail    mail o zmianie / anulowaniu / przywróceniu przez obsługę  (jednorazowy token z panelu)
 *   POST /api/cancelled     gość odwołał z linku → powiadomienie na telefony obsługi  (token z maila)
 *   POST /api/order         zamówienie jedzenia (Turnstile)                       + mail i push  → order-handler.js
 *   POST /api/order-cancel  gość odwołał zamówienie (token)                         + mail i push  → order-handler.js
 *   POST /api/push-config   czy powiadomienia push są włączone + klucz publiczny VAPID (dla panelu)
 *   POST /api/cron          przypomnienia i poranny mail (GitHub Actions co godzinę, nagłówek z CRON_SECRET)
 *
 * Restaurację zawsze wskazuje RESTAURANT_SLUG ze zmiennych strony — nigdy treść żądania.
 */

import { handleReserve, UNAVAILABLE } from './reserve-handler.js';
import { handleOrder, handleOrderCancel } from './order-handler.js';
import { reply, readJson, verifyTurnstile, captchaKey, callRpc, safeEqual, methodNotAllowed, optionalText, cleanName, DATE_RE, TIME_RE, TOKEN_RE, UUID_RE, LANG_RE } from './http.js';
import { createMailer } from './mailer.js';
import { confirmationEmail, reservationIcs, inquiryGuestEmail, inquiryRestaurantEmail, digestEmail } from './confirmation-email.js';
import { pushEnabled, notifyNewReservation, notifyChanged, notifyCancelled, notifyNewInquiry, inBackground } from './push.js';
import { normalizePhone } from '../client/phone.js';
import { normalizeEmail } from '../client/email.js';

// Mała paczka wysyłana równolegle: gdyby żądanie zostało ucięte, w limbo zostaje najwyżej kilka przypomnień.
const MAX_REMINDERS_PER_RUN = 10;

function baseEnvOk(env) {
  return Boolean(env.RESTAURANT_SLUG && env.SUPABASE_URL && env.SUPABASE_SECRET_KEY);
}

/** Mail do gościa o rezerwacji (potwierdzenie / zmiana / przypomnienie / odwołanie przez restaurację); .ics tylko przy dwóch pierwszych. */
export async function sendReservationMail(mailer, brand, { kind, to, lang, reservation, restaurant, cancelUrl, cancelMinBefore, cancellable, confirmable }) {
  const { subject, text, html } = confirmationEmail({ reservation, restaurant, brand, cancelUrl, cancelMinBefore, cancellable, confirmable, lang, kind });
  const attachments = kind === 'reminder' || kind === 'cancelled' ? [] : [reservationIcs({ reservation, restaurant, cancelUrl, lang, host: new URL(cancelUrl).host })];
  await mailer.send({ fromName: restaurant.name, to, subject, text, html, attachments });
}

// ——— /api/change ———

export function parseChange(body) {
  if (!body || typeof body !== 'object') return null;
  const { token, date, time, party, duration } = body;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null;
  if (typeof time !== 'string' || !TIME_RE.test(time)) return null;
  if (!Number.isInteger(party) || party < 1 || party > 50) return null;
  if (!Number.isInteger(duration) || duration < 30 || duration > 480) return null;
  return { token, date, time, party, duration };
}

export async function handleChange(ctx, { mailer, brand }) {
  const { request, env } = ctx;
  if (!baseEnvOk(env)) return reply(500, { ok: false, error: 'server' });
  const { body, origin, error } = await readJson(request, 1024);
  if (error) return error;
  const input = parseChange(body);
  if (!input) return reply(400, { ok: false, error: 'invalid' });

  let result;
  try {
    result = await callRpc(env, 'change_reservation_by_token', {
      p_token: input.token, p_date: input.date, p_time: input.time, p_party: input.party, p_duration: input.duration,
      p_slug: env.RESTAURANT_SLUG,
    });
  } catch (err) {
    console.error('Supabase', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });

  if (!result.ok) {
    if (result.error === 'not_found') return reply(404, { ok: false, error: 'not_found' });
    if (['too_late', 'unchanged', 'too_many_changes'].includes(result.error)) return reply(409, { ok: false, error: result.error });
    if (UNAVAILABLE.has(result.error)) return reply(409, { ok: false, error: result.error === 'slot_taken' ? 'slot_taken' : 'unavailable' });
    return reply(422, { ok: false, error: 'invalid' });
  }
  inBackground(ctx, notifyChanged(env, result.reservation));

  let email = 'skipped';
  if (result.to) {
    try {
      await sendReservationMail(mailer, brand, {
        kind: 'changed', to: result.to, lang: result.lang, reservation: result.reservation, restaurant: result.restaurant,
        cancelUrl: `${origin}/odwolaj/#${input.token}`, cancelMinBefore: result.cancel_min_before, cancellable: result.cancellable !== false,
      });
      email = 'sent';
    } catch (err) {
      console.error('Mail o zmianie terminu', err?.message);
      email = 'failed';
    }
  }
  return reply(200, { ok: true, reservation: result.reservation, email });
}

// ——— /api/inquiry ———

export function parseInquiry(body) {
  if (!body || typeof body !== 'object') return null;
  const { requestId, kind, date, time, party, name, phone, email, message, lang, turnstileToken } = body;
  if (typeof requestId !== 'string' || !UUID_RE.test(requestId)) return null;
  if (kind !== 'group' && kind !== 'exclusive') return null;
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null;
  if (time !== undefined && time !== null && time !== '' && (typeof time !== 'string' || !TIME_RE.test(time))) return null;
  if (!Number.isInteger(party) || party < 1 || party > 500) return null;
  const guestName = cleanName(name);
  if (!guestName || guestName.length > 80) return null;
  const cleanPhone = normalizePhone(phone);
  const cleanEmail = normalizeEmail(email);
  if (!cleanPhone || !cleanEmail) return null;
  const m = optionalText(message, 1000);
  if (!m.ok) return null;
  if (lang !== undefined && (typeof lang !== 'string' || !LANG_RE.test(lang))) return null;
  if (typeof turnstileToken !== 'string' || turnstileToken.length < 10 || turnstileToken.length > 2048) return null;
  return {
    requestId, kind, date, time: time || null, party, name: guestName, phone: cleanPhone, email: cleanEmail,
    message: m.value, lang: lang ?? 'pl', turnstileToken,
  };
}

export async function handleInquiry(ctx, { mailer, brand }) {
  const { request, env } = ctx;
  if (!baseEnvOk(env) || !env.TURNSTILE_SECRET_KEY) return reply(500, { ok: false, error: 'server' });
  // Wiadomość do 1000 znaków + token Turnstile mogą razem przekroczyć 4 KB (polskie znaki i emoji to 2-4 bajty).
  const { body, origin, error } = await readJson(request, 8192);
  if (error) return error;
  const input = parseInquiry(body);
  if (!input) return reply(400, { ok: false, error: 'invalid' });

  let human = false;
  try {
    human = await verifyTurnstile(input.turnstileToken, request.headers.get('CF-Connecting-IP'), await captchaKey(input.requestId, input.turnstileToken), env);
  } catch (err) {
    console.error('Turnstile', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!human) return reply(403, { ok: false, error: 'captcha' });

  let result;
  try {
    result = await callRpc(env, 'create_inquiry', {
      p_slug: env.RESTAURANT_SLUG, p_request_id: input.requestId, p_kind: input.kind, p_date: input.date, p_time: input.time,
      p_party: input.party, p_name: input.name, p_phone: input.phone, p_email: input.email, p_message: input.message, p_lang: input.lang,
    });
  } catch (err) {
    console.error('Supabase', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });

  if (!result.ok) {
    if (result.error === 'limit') return reply(429, { ok: false, error: 'limit' });
    if (result.error === 'disabled') return reply(409, { ok: false, error: 'disabled' });
    if (result.error === 'too_small') return reply(422, { ok: false, error: 'too_small' });
    if (result.error === 'not_found') {
      console.error('RSaaS: restauracja', env.RESTAURANT_SLUG, result.error);
      return reply(500, { ok: false, error: 'server' });
    }
    return reply(422, { ok: false, error: 'invalid' });
  }
  if (result.created !== true) return reply(200, { ok: true, email: 'skipped' });

  // Push do obsługi po odpowiedzi do gościa; jego błąd niczego nie psuje. Tylko termin i liczba osób.
  inBackground(ctx, notifyNewInquiry(env, result.inquiry));

  // Najpierw restauracja (to ważniejsze), potem potwierdzenie dla gościa.
  let email = 'sent';
  try {
    const m = inquiryRestaurantEmail({ inquiry: result.inquiry, restaurant: result.restaurant, brand, panelUrl: `${origin}/panel/` });
    await mailer.send({ fromName: result.restaurant.name, to: result.notify_email, replyTo: result.inquiry.guest_email, ...m });
  } catch (err) {
    console.error('Mail z zapytaniem do restauracji', err?.message);
    email = 'failed';
  }
  try {
    const m = inquiryGuestEmail({ inquiry: result.inquiry, restaurant: result.restaurant, brand });
    await mailer.send({ fromName: result.restaurant.name, to: result.inquiry.guest_email, replyTo: result.notify_email, ...m });
  } catch (err) {
    console.error('Mail z potwierdzeniem zapytania', err?.message);
  }
  // Zapytanie jest w bazie i w panelu nawet bez maila.
  return reply(200, { ok: true, email });
}

// ——— /api/cancelled ———

/** Gość odwołał rezerwację (strona woła bazę sama), tu tylko powiadamiamy obsługę. Baza pilnuje, że raz. */
export async function handleCancelled(ctx) {
  const { request, env } = ctx;
  if (!baseEnvOk(env)) return reply(500, { ok: false, error: 'server' });
  const { body, error } = await readJson(request, 512);
  if (error) return error;
  if (!body || typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) return reply(400, { ok: false, error: 'invalid' });
  const result = await callRpc(env, 'claim_guest_cancel_push', { p_slug: env.RESTAURANT_SLUG, p_token: body.token })
    .catch((err) => { console.error('claim_guest_cancel_push', err); return null; });
  if (!result?.ok) return reply(result ? 404 : 502, { ok: false, error: result ? 'not_found' : 'server' });
  inBackground(ctx, notifyCancelled(env, result.reservation));
  return reply(200, { ok: true });
}

// ——— /api/confirm-mail i /api/staff-mail ———

const NOTICE_KINDS = new Set(['changed', 'cancelled', 'confirmed']);

export const handleConfirmMail = (ctx, deps) => sendClaimedMail(ctx, deps, { claim: 'claim_confirmation_mail', release: 'release_confirmation_mail' });
export const handleStaffMail = (ctx, deps) => sendClaimedMail(ctx, deps, { claim: 'claim_notice_mail', release: 'release_notice_mail' });

async function sendClaimedMail({ request, env }, { mailer, brand }, rpc) {
  if (!baseEnvOk(env)) return reply(500, { ok: false, error: 'server' });
  const { body, origin, error } = await readJson(request, 512);
  if (error) return error;
  if (!body || typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) return reply(400, { ok: false, error: 'invalid' });

  let result;
  try {
    result = await callRpc(env, rpc.claim, { p_slug: env.RESTAURANT_SLUG, p_token: body.token });
  } catch (err) {
    console.error('Supabase', err);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });
  if (!result.ok) return reply(result.error === 'already_sent' ? 409 : 404, { ok: false, error: result.error });

  try {
    await sendReservationMail(mailer, brand, {
      kind: NOTICE_KINDS.has(result.kind) ? result.kind : 'confirmed', to: result.to, lang: result.lang, reservation: result.reservation, restaurant: result.restaurant,
      cancelUrl: `${origin}/odwolaj/#${body.token}`, cancelMinBefore: result.cancel_min_before, cancellable: result.cancellable !== false,
    });
    return reply(200, { ok: true, email: 'sent' });
  } catch (err) {
    console.error('Mail z panelu', rpc.claim, err?.message);
    // znacznik „wysłano” wraca, żeby dało się spróbować jeszcze raz
    await callRpc(env, rpc.release, { p_slug: env.RESTAURANT_SLUG, p_token: body.token }).catch(() => {});
    return reply(200, { ok: true, email: 'failed' });
  }
}

// ——— /api/push-config ———

/** Panel pyta, czy pokazać przycisk powiadomień. Klucz publiczny VAPID jest jawny z założenia. */
export async function handlePushConfig({ request, env }) {
  const { error } = await readJson(request, 256);
  if (error) return error;
  if (!pushEnabled(env)) return reply(200, { ok: true, enabled: false });
  return reply(200, { ok: true, enabled: true, publicKey: env.VAPID_PUBLIC_KEY });
}

// ——— /api/cron ———

export async function handleCron({ request, env }, { mailer, brand }) {
  if (!baseEnvOk(env) || !env.CRON_SECRET || env.CRON_SECRET.length < 32) {
    console.error('Cron: brak CRON_SECRET (min. 32 znaki) albo zmiennych Supabase');
    return reply(500, { ok: false, error: 'server' });
  }
  const auth = request.headers.get('authorization') ?? '';
  if (!(await safeEqual(auth, `Bearer ${env.CRON_SECRET}`))) {
    return reply(401, { ok: false, error: 'unauthorized' });
  }
  const origin = new URL(request.url).origin;
  const slug = env.RESTAURANT_SLUG;
  const out = { ok: true, reminders: { sent: 0, failed: 0 }, digest: 'skipped' };

  // Przypomnienia
  const claimed = await callRpc(env, 'claim_reminders', { p_slug: slug, p_limit: MAX_REMINDERS_PER_RUN }).catch((err) => { console.error('claim_reminders', err); return null; });
  if (!claimed?.ok) {
    out.ok = false;
    out.reminders.error = 'claim';
  } else {
    await Promise.allSettled((claimed.items ?? []).map(async (item) => {
      try {
        if (!TOKEN_RE.test(item.token ?? '')) throw new Error('zły token');
        await sendReservationMail(mailer, brand, {
          kind: 'reminder', to: item.to, lang: item.lang, reservation: item.reservation, restaurant: item.restaurant,
          cancelUrl: `${origin}/odwolaj/#${item.token}`, cancelMinBefore: item.cancel_min_before, cancellable: item.cancellable !== false, confirmable: item.confirmable === true,
        });
        out.reminders.sent++;
      } catch (err) {
        console.error('Przypomnienie', item.reservation?.id, err?.message);
        out.reminders.failed++;
        await callRpc(env, 'release_reminder', { p_slug: slug, p_id: item.reservation?.id }).catch(() => {});
      }
    }));
  }

  // Poranny mail
  const digest = await callRpc(env, 'claim_digest', { p_slug: slug }).catch((err) => { console.error('claim_digest', err); return null; });
  if (!digest?.ok) {
    out.ok = false;
    out.digest = 'error';
  } else if (digest.due) {
    try {
      const m = digestEmail({ digest, brand, panelUrl: `${origin}/panel/` });
      await mailer.send({ fromName: digest.restaurant.name, to: digest.to, ...m });
      out.digest = 'sent';
    } catch (err) {
      console.error('Poranny mail', err?.message);
      out.digest = 'failed';
      await callRpc(env, 'release_digest', { p_slug: slug }).catch(() => {});
    }
  }

  return reply(out.ok ? 200 : 502, out);
}

// ——— router ———

const ROUTES = {
  reserve: (ctx, deps) => handleReserve(ctx, {
    sendConfirmation: (env, mail) => sendReservationMail(deps.mailer, deps.brand, { kind: 'confirmed', ...mail }),
    afterCreated: (result) => inBackground(ctx, notifyNewReservation(ctx.env, result.reservation)),
  }),
  change: handleChange,
  inquiry: handleInquiry,
  'confirm-mail': handleConfirmMail,
  'staff-mail': handleStaffMail,
  cancelled: handleCancelled,
  'push-config': handlePushConfig,
  order: handleOrder,
  'order-cancel': handleOrderCancel,
  cron: handleCron,
};

/**
 * @param {{ request: Request, env: object }} context
 * @param {{ brand?: object, connect?: Function, mailer?: object }} site
 */
export async function handleApi(context, { brand = {}, connect, mailer } = {}) {
  const route = new URL(context.request.url).pathname.replace(/^\/api\//, '').replace(/\/+$/, '');
  const handler = Object.hasOwn(ROUTES, route) ? ROUTES[route] : null;
  if (!handler) return reply(404, { ok: false, error: 'not_found' });
  if (context.request.method !== 'POST') return methodNotAllowed();
  return handler(context, { brand, mailer: mailer ?? createMailer(context.env, { connect }) });
}
