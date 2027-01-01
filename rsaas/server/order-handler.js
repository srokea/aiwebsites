/**
 * RSaaS. POST /api/order i /api/order-cancel — zamówienia jedzenia (odbiór i dowóz, płatność na miejscu).
 *
 * Domyślnie wyłączone dla każdej restauracji (order_settings.enabled w bazie). Ceny liczy wyłącznie baza:
 * serwer nie przekazuje cen z żądania poza sumą do porównania (expectedTotal).
 * Router: rsaas/server/api.js. Zmienne środowiskowe te same co przy rezerwacjach (reserve-handler.js).
 *
 * Logi bez tokenu, telefonu, adresu i treści zamówienia.
 */

import { normalizePhone } from '../client/phone.js';
import { normalizeEmail } from '../client/email.js';
import {
  reply, readJson, verifyTurnstile, callRpc, optionalText, cleanName,
  UUID_RE, TIME_RE, TOKEN_RE, REF_RE,
} from './http.js';
import { notifyNewOrder, notifyOrderCancelled, inBackground } from './push.js';
import { orderRestaurantEmail, orderCancelledEmail, orderGuestEmail } from './order-email.js';

const ID_RE = /^[a-z0-9-]{1,60}$/;
const MAX_BODY = 32768;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && ID_RE.test(v);

/** Pole w jednej linii: undefined / null / '' → null; za długie albo nie tekst → ok: false. */
function line1(value, max) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const v = cleanName(value);
  return v.length > max ? { ok: false } : { ok: true, value: v || null };
}

function parseLine(raw) {
  if (!isObject(raw)) return null;
  const { item, size, options = [], qty, note } = raw;
  if (!isId(item)) return null;
  if (size !== undefined && size !== null && !isId(size)) return null;
  if (!Array.isArray(options) || options.length > 30 || !options.every(isId) || new Set(options).size !== options.length) return null;
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) return null;
  const n = line1(note, 140);
  if (!n.ok) return null;
  return { item, size: size ?? null, options: [...options], qty, note: n.value };
}

function parseAddress(raw) {
  if (!isObject(raw)) return null;
  const street = line1(raw.street, 120);
  const city = line1(raw.city, 60);
  const flat = line1(raw.flat, 20);
  const note = line1(raw.note, 200);
  if (![street, city, flat, note].every((f) => f.ok) || !street.value || !city.value) return null;
  return { street: street.value, flat: flat.value, city: city.value, note: note.value };
}

/** Sprawdza kształt danych. Menu, ceny, godziny i limity sprawdza baza. */
export function parseOrder(body) {
  if (!isObject(body)) return null;
  const { requestId, mode, when, lines, name, phone, email, address, payment, comment, expectedTotal, acceptedRules, turnstileToken, ref } = body;

  if (typeof requestId !== 'string' || !UUID_RE.test(requestId)) return null;
  if (mode !== 'pickup' && mode !== 'delivery') return null;
  if (when !== 'asap' && (typeof when !== 'string' || !TIME_RE.test(when))) return null;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30) return null;
  const cleanLines = lines.map(parseLine);
  if (cleanLines.includes(null)) return null;

  const guestName = cleanName(name);
  if (!guestName || guestName.length > 80) return null;
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;
  let cleanEmail = null;
  if (email !== undefined && email !== null && !(typeof email === 'string' && !email.trim())) {
    cleanEmail = normalizeEmail(email);
    if (!cleanEmail) return null;
  }

  let cleanAddress = null;
  if (mode === 'delivery') {
    cleanAddress = parseAddress(address);
    if (!cleanAddress) return null;
  }
  if (payment !== 'cash' && payment !== 'card') return null;
  const c = optionalText(comment, 300);
  if (!c.ok) return null;
  if (!Number.isSafeInteger(expectedTotal) || expectedTotal < 0 || expectedTotal > 100_000_000) return null;
  if (acceptedRules !== true) return null;
  if (typeof turnstileToken !== 'string' || turnstileToken.length < 10 || turnstileToken.length > 2048) return null;

  // Źródło to tylko statystyka — zły ref nie blokuje zamówienia.
  const cleanRef = typeof ref === 'string' && REF_RE.test(ref.toLowerCase()) ? ref.toLowerCase() : null;

  return {
    requestId, mode, when, lines: cleanLines, name: guestName, phone: cleanPhone, email: cleanEmail,
    address: cleanAddress, payment, comment: c.value, expectedTotal, ref: cleanRef, turnstileToken,
  };
}

/**
 * Token zamówienia wyliczany z requestId: baza trzyma tylko skrót, a ponowiona wysyłka musi dostać ten sam link.
 */
async function orderToken(env, requestId) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SUPABASE_SECRET_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`order-token:v1:${env.RESTAURANT_SLUG}:${requestId.toLowerCase()}`));
  return [...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Klucz powtórki dla Turnstile: osobny dla każdej pary próba + token. Ta sama wysyłka drugi raz nie zużywa tokenu,
 * a ponowienie po błędzie serwera przychodzi z nowym tokenem i musi dostać nowy klucz.
 */
async function captchaKey(requestId, turnstileToken) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${requestId}:${turnstileToken}`));
  const x = [...new Uint8Array(hash).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20)}`;
}

/** RPC, które nie rzuca: null = brak odpowiedzi. */
async function rpc(env, name, args) {
  try {
    return await callRpc(env, name, args);
  } catch (err) {
    console.error('Supabase', name, err?.name);
    return null;
  }
}

/** true = mail wyszedł. Treść błędu pomijamy w logu: bywa w niej adres odbiorcy. */
async function trySend(mailer, what, build) {
  try {
    await mailer.send(build());
    return true;
  } catch (err) {
    console.error(what, err?.name);
    return false;
  }
}

const reportNotice = (env, token, kind, sent) => rpc(env, 'report_order_notice', {
  p_slug: env.RESTAURANT_SLUG, p_token: token, p_kind: kind, p_sent: sent,
});

const CONFLICTS = { price_changed: 'total', unavailable: 'item', min_total: 'min_total', closed: null, disabled: null };

function orderError(env, result) {
  const { error } = result;
  if (Object.hasOwn(CONFLICTS, error)) {
    const extra = CONFLICTS[error];
    return reply(409, { ok: false, error, ...(extra && { [extra]: result[extra] }) });
  }
  if (error === 'limit') return reply(429, { ok: false, error });
  if (error === 'not_found' || error === 'not_configured') {
    console.error('RSaaS: restauracja', env.RESTAURANT_SLUG, error);
    return reply(500, { ok: false, error: 'server' });
  }
  return reply(422, { ok: false, error: 'invalid' });
}

export async function handleOrder(ctx, { mailer, brand }) {
  const { request, env } = ctx;
  if (!env.RESTAURANT_SLUG || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY || !env.TURNSTILE_SECRET_KEY) {
    console.error('Brak zmiennych środowiskowych zamówień');
    return reply(500, { ok: false, error: 'server' });
  }
  const { body, origin, error } = await readJson(request, MAX_BODY);
  if (error) return error;
  const input = parseOrder(body);
  if (!input) return reply(400, { ok: false, error: 'invalid' });

  let human = false;
  try {
    human = await verifyTurnstile(input.turnstileToken, request.headers.get('CF-Connecting-IP'), await captchaKey(input.requestId, input.turnstileToken), env);
  } catch (err) {
    console.error('Turnstile', err?.name);
    return reply(502, { ok: false, error: 'server' });
  }
  if (!human) return reply(403, { ok: false, error: 'captcha' });

  const token = await orderToken(env, input.requestId);
  const result = await rpc(env, 'create_order', {
    p_slug: env.RESTAURANT_SLUG,
    p_request_id: input.requestId,
    p_token: token,
    p_order: {
      mode: input.mode, when: input.when, lines: input.lines, name: input.name, phone: input.phone, email: input.email,
      address: input.address, payment: input.payment, comment: input.comment, expected_total: input.expectedTotal, ref: input.ref,
    },
  });
  if (!result) return reply(502, { ok: false, error: 'server' });
  if (!result.ok) return orderError(env, result);

  // Claim także przy powtórce: jeśli poprzednio mail do restauracji nie wyszedł, próbujemy jeszcze raz.
  const claim = await rpc(env, 'claim_order_notice', { p_slug: env.RESTAURANT_SLUG, p_token: token });
  let notified = claim?.error === 'already_sent';
  let email = 'skipped';

  if (claim?.ok) {
    const pushed = notifyNewOrder(env, claim.order);
    inBackground(ctx, pushed);

    const sent = await trySend(mailer, 'Mail z zamówieniem do restauracji', () => ({
      fromName: claim.restaurant.name, to: claim.notify_email, replyTo: claim.order.guest_email ?? undefined,
      ...orderRestaurantEmail({ order: claim.order, restaurant: claim.restaurant, brand, panelUrl: `${origin}/panel/` }),
    }));
    await reportNotice(env, token, 'new', sent);
    notified = sent || (await pushed).sent > 0;

    // Mail do gościa tylko raz, przy nowym zamówieniu.
    if (result.created === true && input.email) {
      email = await trySend(mailer, 'Mail z zamówieniem do gościa', () => ({
        fromName: result.restaurant.name, to: input.email,
        ...orderGuestEmail({ order: result.order, restaurant: result.restaurant, brand, url: `${origin}/zamowienie/#${token}` }),
      })) ? 'sent' : 'failed';
    }
  }

  return reply(200, { ok: true, order: result.order, token, email, notified });
}

export async function handleOrderCancel(ctx, { mailer, brand }) {
  const { request, env } = ctx;
  if (!env.RESTAURANT_SLUG || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return reply(500, { ok: false, error: 'server' });
  const { body, origin, error } = await readJson(request, 512);
  if (error) return error;
  if (!body || typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) return reply(400, { ok: false, error: 'invalid' });

  const result = await rpc(env, 'claim_order_cancel', { p_slug: env.RESTAURANT_SLUG, p_token: body.token });
  if (!result) return reply(502, { ok: false, error: 'server' });
  if (!result.ok) {
    return result.error === 'too_late'
      ? reply(409, { ok: false, error: 'too_late' })
      : reply(404, { ok: false, error: 'not_found' });
  }

  // claimed: false = restauracja już o tym wie.
  let notified = true;
  if (result.claimed === true) {
    const pushed = notifyOrderCancelled(env, result.order);
    inBackground(ctx, pushed);
    const sent = await trySend(mailer, 'Mail o anulowaniu zamówienia', () => ({
      fromName: result.restaurant.name, to: result.notify_email,
      ...orderCancelledEmail({ order: result.order, restaurant: result.restaurant, brand, panelUrl: `${origin}/panel/` }),
    }));
    await reportNotice(env, body.token, 'cancelled', sent);
    notified = sent || (await pushed).sent > 0;
  }
  return reply(200, { ok: true, order: result.order, restaurant: result.restaurant, notified });
}
