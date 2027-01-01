// RSaaS. Powiadomienia push do obsługi: nowa rezerwacja online, zmiana i odwołanie przez gościa, nowe zapytanie.
// Informacyjne — rezerwacji nikt nie akceptuje. Treść bez danych gościa (imię, telefon, e-mail, uwagi) — patrz push-messages.js.
//
// Zmienne (Cloudflare Pages → Variables and Secrets), wszystkie trzy albo funkcja wyłączona:
//   VAPID_PUBLIC_KEY   klucz publiczny (65 bajtów, base64url) — jawny, panel pobiera go z /api/push-config
//   VAPID_PRIVATE_KEY  klucz prywatny (32 bajty, base64url) — Secret
//   VAPID_SUBJECT      mailto:<skrzynka agencji> albo https://<strona>
// Para kluczy: node rsaas/scripts/vapid-keys.mjs

import { callRpc } from './http.js';
import { sendWebPush, validVapidKeys } from './webpush.js';
import { reservationPush, changedPush, cancelledPush, inquiryPush, orderPush, orderCancelledPush } from './push-messages.js';

const MAX_TARGETS = 30;

/** Funkcja włączona tylko przy kompletnej i poprawnej konfiguracji (brak = cicho wyłączona, bez błędów). */
export function pushEnabled(env) {
  const subject = String(env?.VAPID_SUBJECT ?? '');
  return Boolean(
    env?.VAPID_PUBLIC_KEY && env?.VAPID_PRIVATE_KEY
    && /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)
    && validVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY),
  );
}

/**
 * Wysyła `message` na wszystkie urządzenia obsługi restauracji z RESTAURANT_SLUG, a wynik zgłasza bazie
 * (udane → last_ok_at, 404/410 → usunięcie subskrypcji). NIGDY nie rzuca — błąd push nie może zepsuć rezerwacji.
 * @returns {Promise<{ sent: number, removed: number, failed: number }>}
 */
export async function notifyStaff(env, message, { fetchImpl } = {}) {
  const out = { sent: 0, removed: 0, failed: 0 };
  try {
    if (!pushEnabled(env) || !message || !env.RESTAURANT_SLUG || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return out;
    const targets = await callRpc(env, 'push_targets', { p_slug: env.RESTAURANT_SLUG });
    if (!Array.isArray(targets) || !targets.length) return out;

    const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
    const list = targets.slice(0, MAX_TARGETS);
    const results = await Promise.all(list.map((subscription) => sendWebPush({ subscription, message, vapid, fetchImpl })));

    const ok = []; const gone = [];
    results.forEach((r, i) => {
      if (r === 'ok') { ok.push(list[i].endpoint); out.sent++; }
      else if (r === 'gone') { gone.push(list[i].endpoint); out.removed++; }
      else out.failed++;
    });
    if (ok.length || gone.length) {
      await callRpc(env, 'push_report', { p_slug: env.RESTAURANT_SLUG, p_ok: ok, p_gone: gone });
    }
  } catch (err) {
    console.error('notifyStaff', err?.name ?? 'błąd');
  }
  return out;
}

export const notifyNewReservation = (env, reservation, opts) => notifyStaff(env, reservationPush(reservation), opts);
export const notifyChanged = (env, reservation, opts) => notifyStaff(env, changedPush(reservation), opts);
export const notifyCancelled = (env, reservation, opts) => notifyStaff(env, cancelledPush(reservation), opts);
export const notifyNewInquiry = (env, inquiry, opts) => notifyStaff(env, inquiryPush(inquiry), opts);
export const notifyNewOrder = (env, order, opts) => notifyStaff(env, orderPush(order), opts);
export const notifyOrderCancelled = (env, order, opts) => notifyStaff(env, orderCancelledPush(order), opts);

/**
 * Wysyłka „po odpowiedzi do gościa”: context.waitUntil (Pages Functions) trzyma pracę przy życiu
 * po zwróceniu odpowiedzi. Bez waitUntil (testy, inne środowiska) praca idzie sama; wynik jest zwracany.
 */
export function inBackground(context, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  if (typeof context?.waitUntil === 'function') context.waitUntil(safe);
  return safe;
}
