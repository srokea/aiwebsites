/**
 * DSaaS. Wszystkie funkcje /api/* strony gabinetu. Plik strony functions/api/[[path]].js
 * podaje tylko to, co jej własne: wygląd maili (brand) i gniazda TCP (cloudflare:sockets, dla SMTP).
 *
 *   POST /api/request      formularz „Poproś o termin” (Turnstile)   + mail do recepcji (bez danych pacjenta) i do pacjenta (w tle)
 *   POST /api/confirm      potwierdzenie terminu z panelu             (token zna tylko obsługa) + .ics
 *   POST /api/unsubscribe  wypis z przypomnień i próśb o opinię       (token z maila, przycisk na /wypis/)
 *   POST /api/cron         ponowienie maili do recepcji, przypomnienia, opinie, przeglądy, podsumowanie (GitHub Actions co godzinę, CRON_SECRET)
 *
 * Gabinet zawsze wskazuje CLINIC_SLUG ze zmiennych strony, nigdy treść żądania. Wersję zgody ustawia serwer.
 * W logach tylko identyfikatory: bez adresów e-mail, telefonów i imion.
 */

import { reply, readJson, verifyTurnstile, callRpc, safeEqual, methodNotAllowed, cleanName, siteHosts, UUID_RE, TOKEN_RE } from '../../rsaas/server/http.js';
import { createMailer } from '../../rsaas/server/mailer.js';
import { normalizePhone } from '../../rsaas/client/phone.js';
import { normalizeEmail } from '../../rsaas/client/email.js';
import { CONSENT_VERSION, CONSENT_VERSION_MESSAGE, KIND_CODES, TIME_CODES } from '../client/options.js';
import {
  requestClinicEmail, requestPatientEmail, appointmentEmail, appointmentIcs, reviewEmail, recallEmail, summaryEmail,
} from './emails.js';

// Mała paczka wysyłana równolegle: gdyby żądanie zostało ucięte, w limbo zostaje najwyżej kilka wiadomości.
const MAX_PER_RUN = 10;

const LOCATION_RE = /^[a-z0-9-]{1,20}$/;

// Adresy zarezerwowane (demo, testy): mail na nie nie wychodzi.
const RESERVED_RE = /@(?:[^@\s]*\.)?(?:example\.(?:com|org|net)|test|example|invalid|localhost)$/i;
export const isReservedAddress = (address) => RESERVED_RE.test(String(address ?? '').trim());

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * SITE_HOST (opcjonalnie): gdy ustawiony, API odpowiada tylko na własnej domenie (+ localhost dla wrangler).
 * Adres <projekt>.pages.dev i Preview inaczej omijałyby Turnstile i reguły WAF przypięte do domeny.
 */
export function hostAllowed(url, env) {
  const hosts = siteHosts(env);
  if (!hosts.length) return true;
  const { hostname } = new URL(url);
  return LOCAL_HOSTS.has(hostname) || hosts.includes(hostname.toLowerCase());
}

/**
 * Bazowy adres do linków w mailach. SITE_URL (np. https://perfectsmile.pl) — bez ścieżki.
 * Bez niej (albo przy złej wartości) bierzemy adres z żądania; w cronie to host wywołania z GitHuba,
 * więc dajemy ostrzeżenie w logu (`warn`).
 */
export function siteOrigin(env, fallback, { warn = false } = {}) {
  try {
    const u = new URL(String(env.SITE_URL ?? ''));
    if (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname))) return u.origin;
  } catch { /* brak albo zły SITE_URL */ }
  if (warn) console.warn('DSaaS: brak poprawnego SITE_URL — linki w mailach z adresu żądania (ustaw SITE_URL, np. https://domena.pl)');
  return fallback;
}

function baseEnvOk(env) {
  return Boolean(env.CLINIC_SLUG && env.SUPABASE_URL && env.SUPABASE_SECRET_KEY);
}

/** Komunikat błędu bez adresów e-mail (do logów). */
const safeMessage = (err) => String(err?.message ?? err ?? '').replace(/[^\s<>"']+@[^\s<>"']+/g, '[adres]').slice(0, 120);

/** Jedyna droga wysyłki: 'skipped' dla adresu zarezerwowanego, 'sent' po wysłaniu, błąd mailera leci wyżej. */
export async function send(mailer, msg) {
  if (isReservedAddress(msg.to)) return 'skipped';
  await mailer.send(msg);
  return 'sent';
}

const clinicOf = (payload, brand) => ({ name: payload?.clinic?.name ?? (typeof payload?.clinic === 'string' ? payload.clinic : null) ?? brand?.name ?? 'Gabinet' });

// ——— /api/request ———

/** Zwraca oczyszczone dane albo null. Pola spoza listy są ignorowane. */
export function parseRequest(body, { reviewConsentEnabled = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { requestId, location, kind, days, timeOfDay, name, phone, email, recallConsent, reviewConsent, turnstileToken } = body;
  if (typeof requestId !== 'string' || !UUID_RE.test(requestId)) return null;
  if (typeof location !== 'string' || !LOCATION_RE.test(location)) return null;
  if (typeof kind !== 'string' || !KIND_CODES.includes(kind)) return null;

  let dayList = [];
  if (days !== undefined && days !== null) {
    if (!Array.isArray(days) || days.length > 6) return null;
    if (!days.every((d) => Number.isInteger(d) && d >= 1 && d <= 6)) return null;
    if (new Set(days).size !== days.length) return null;
    dayList = [...days];
  }

  let tod = 'dowolna';
  if (timeOfDay !== undefined && timeOfDay !== null) {
    if (typeof timeOfDay !== 'string' || !TIME_CODES.includes(timeOfDay)) return null;
    tod = timeOfDay;
  }

  const patientName = cleanName(name);
  if (!patientName || patientName.length > 80) return null;
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;

  let cleanEmail = null;
  if (email !== undefined && email !== null && email !== '') {
    cleanEmail = normalizeEmail(email);
    if (!cleanEmail) return null;
  }

  for (const flag of [recallConsent, reviewConsent]) {
    if (flag !== undefined && typeof flag !== 'boolean') return null;
  }
  const recall = recallConsent === true;
  // Zgoda na opinię tylko gdy włączona zmienną serwera (formularz ją wtedy pokazuje); inaczej ją zerujemy.
  const review = reviewConsentEnabled && reviewConsent === true;
  if ((recall || reviewConsent === true) && !cleanEmail) return null;

  if (typeof turnstileToken !== 'string' || turnstileToken.length < 10 || turnstileToken.length > 2048) return null;

  return {
    requestId, location, kind, days: dayList, timeOfDay: tod, name: patientName, phone: cleanPhone, email: cleanEmail,
    recallConsent: recall, reviewConsent: review, turnstileToken,
  };
}

/**
 * Skrót adresu IP do limitu próśb na godzinę: SHA-256 z solą (IP_SALT, a gdy jej brak: CLINIC_SLUG).
 * Surowy adres nie trafia do bazy ani do logów. Brak adresu (np. lokalnie) = null, limit na IP wtedy nie działa.
 */
export async function hashIp(ip, env) {
  const value = String(ip ?? '').trim();
  if (!value) return null;
  const salt = env.IP_SALT || env.CLINIC_SLUG;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${value}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** REVIEW_CONSENT_ENABLED=true włącza zapis zgody na opinię (domyślnie wyłączone). */
const reviewConsentEnabled = (env) => ['true', '1'].includes(String(env.REVIEW_CONSENT_ENABLED ?? '').toLowerCase());

export async function handleRequest(context, { mailer, brand }) {
  const { request, env } = context;
  if (!baseEnvOk(env) || !env.TURNSTILE_SECRET_KEY) return reply(500, { ok: false, error: 'server' });
  const { body, origin, error } = await readJson(request, 4096);
  if (error) return error;
  const input = parseRequest(body, { reviewConsentEnabled: reviewConsentEnabled(env) });
  if (!input) return reply(400, { ok: false, error: 'invalid' });
  // Formularz ze starą treścią zgód nie zapisuje zgód pod nową wersją.
  if (body.consentVersion !== CONSENT_VERSION) {
    return reply(409, { ok: false, error: 'consent_version', message: CONSENT_VERSION_MESSAGE });
  }

  const ip = request.headers.get('CF-Connecting-IP');
  let human = false;
  try {
    human = await verifyTurnstile(input.turnstileToken, ip, input.requestId, env);
  } catch (err) {
    console.error('Turnstile', safeMessage(err));
    return reply(502, { ok: false, error: 'server' });
  }
  if (!human) return reply(403, { ok: false, error: 'captcha' });

  let result;
  try {
    const ipHash = await hashIp(ip, env);
    result = await callRpc(env, 'create_request', {
      p_slug: env.CLINIC_SLUG, p_request_id: input.requestId, p_location: input.location, p_kind: input.kind,
      p_days: input.days, p_time_of_day: input.timeOfDay, p_name: input.name, p_phone: input.phone, p_email: input.email,
      p_recall_consent: input.recallConsent, p_review_consent: input.reviewConsent, p_consent_version: CONSENT_VERSION, p_ip_hash: ipHash,
    });
  } catch (err) {
    console.error('Supabase', safeMessage(err));
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });

  if (!result.ok) {
    // Limit „osoby” (numer, e-mail): odpowiedź jak przy sukcesie, bez maila. Dzięki temu formularz nie zdradza,
    // czy dany numer albo adres ma już otwartą prośbę.
    if (result.error === 'limit') return reply(200, QUEUED);
    if (result.error === 'busy') return reply(429, { ok: false, error: 'busy' });
    if (result.error === 'disabled') return reply(409, { ok: false, error: 'disabled' });
    if (result.error === 'not_found') {
      console.error('DSaaS: gabinet albo lokalizacja nie istnieje', result.error);
      return reply(500, { ok: false, error: 'server' });
    }
    return reply(422, { ok: false, error: 'invalid' });
  }
  // Powtórka tej samej prośby (to samo requestId): maili nie wysyłamy drugi raz.
  if (result.created !== true) return reply(200, { ok: true, replay: true });

  // Maile po odpowiedzi do pacjenta: formularz nie czeka na SMTP. Bez waitUntil (testy, lokalnie) czekamy.
  const work = sendRequestMails({ env, mailer, brand, result, input, origin });
  if (typeof context.waitUntil === 'function') inBackground(context, work);
  else await work;
  return reply(200, QUEUED);
}

/**
 * Praca „po odpowiedzi”: context.waitUntil (Pages Functions) trzyma ją przy życiu po zwróceniu odpowiedzi.
 * Wzór: rsaas/server/push.js (inBackground), bez ciągnięcia kodu Web Push.
 */
function inBackground(context, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  context.waitUntil(safe);
  return safe;
}

/** Jedna odpowiedź na sukces i na limit osoby; wynik wysyłki maili nie jest znany w chwili odpowiedzi. */
const QUEUED = { ok: true, email: 'queued' };

/**
 * M1 do recepcji (po wysłaniu znacznik clinic_notified_at; bez niego cron ponowi mail po 15 min)
 * i M2 do pacjenta. Błąd pierwszego nie blokuje drugiego. Prośba jest w bazie i w panelu nawet bez maila.
 */
async function sendRequestMails({ env, mailer, brand, result, input, origin }) {
  const clinic = { name: result.clinic?.name ?? 'Gabinet' };
  const location = result.location ?? {};
  const id = result.request?.id;

  if (result.notify_email) {
    try {
      const m = requestClinicEmail({ clinic, location, brand, panelUrl: `${siteOrigin(env, origin)}/panel/` });
      await send(mailer, { fromName: clinic.name, to: result.notify_email, ...m });
      await callRpc(env, 'mark_clinic_notified', { p_slug: env.CLINIC_SLUG, p_id: id })
        .catch((err) => console.error('Znacznik M1', id, safeMessage(err)));
    } catch (err) {
      console.error('Mail do recepcji', id, safeMessage(err));
    }
  }
  if (input.email) {
    try {
      const m = requestPatientEmail({ request: result.request, clinic, location, brand });
      await send(mailer, { fromName: clinic.name, to: input.email, ...m });
    } catch (err) {
      console.error('Mail do pacjenta', id, safeMessage(err));
    }
  }
}

// ——— /api/confirm ———

export async function handleConfirm({ request, env }, { mailer, brand }) {
  if (!baseEnvOk(env)) return reply(500, { ok: false, error: 'server' });
  const { body, origin, error } = await readJson(request, 512);
  if (error) return error;
  if (!body || typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) return reply(400, { ok: false, error: 'invalid' });

  let result;
  try {
    result = await callRpc(env, 'claim_confirmation', { p_slug: env.CLINIC_SLUG, p_token: body.token });
  } catch (err) {
    console.error('Supabase', safeMessage(err));
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });
  if (!result.ok) return reply(result.error === 'already_sent' ? 409 : 404, { ok: false, error: result.error === 'already_sent' ? 'already_sent' : 'not_found' });

  const req = { ...result.request, name: result.request?.name ?? result.name };
  const clinic = clinicOf(result, brand);
  try {
    const m = appointmentEmail({ kind: req.revision > 0 ? 'changed' : 'confirmed', request: req, clinic, brand });
    const attachments = [appointmentIcs({ request: req, clinic, host: new URL(request.url).host })];
    const email = await send(mailer, { fromName: clinic.name, to: result.to, ...m, attachments });
    return reply(200, { ok: true, email });
  } catch (err) {
    console.error('Mail z potwierdzeniem', req.id, safeMessage(err));
    // znacznik „wysłano” wraca, żeby dało się spróbować jeszcze raz
    await callRpc(env, 'release_confirmation', { p_slug: env.CLINIC_SLUG, p_token: body.token }).catch(() => {});
    return reply(200, { ok: true, email: 'failed' });
  }
}

// ——— /api/unsubscribe ———

export async function handleUnsubscribe({ request, env }) {
  if (!baseEnvOk(env)) return reply(500, { ok: false, error: 'server' });
  const { body, error } = await readJson(request, 512);
  if (error) return error;
  if (!body || typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) return reply(400, { ok: false, error: 'invalid' });

  let result;
  try {
    result = await callRpc(env, 'unsubscribe', { p_slug: env.CLINIC_SLUG, p_token: body.token });
  } catch (err) {
    console.error('Supabase', safeMessage(err));
    return reply(502, { ok: false, error: 'server' });
  }
  if (!result) return reply(502, { ok: false, error: 'server' });
  if (!result.ok) return reply(404, { ok: false, error: 'not_found' });
  return reply(200, result.already ? { ok: true, already: true } : { ok: true });
}

// ——— /api/cron ———

/** Wysyła paczkę równolegle; błąd pojedynczej wiadomości → release i licznik failed. */
async function sendBatch(items, counter, { build, release, label }) {
  await Promise.allSettled(items.slice(0, MAX_PER_RUN).map(async (item) => {
    try {
      const status = await build(item);
      if (status === 'sent') counter.sent++;
    } catch (err) {
      console.error(label, item?.id ?? item?.patient_id ?? item?.request?.id, safeMessage(err));
      counter.failed++;
      await release(item).catch(() => {});
    }
  }));
}

export async function handleCron({ request, env }, { mailer, brand }) {
  if (!baseEnvOk(env) || !env.CRON_SECRET || env.CRON_SECRET.length < 32) {
    console.error('Cron: brak CRON_SECRET (min. 32 znaki) albo zmiennych Supabase');
    return reply(500, { ok: false, error: 'server' });
  }
  const auth = request.headers.get('authorization') ?? '';
  if (!(await safeEqual(auth, `Bearer ${env.CRON_SECRET}`))) {
    return reply(401, { ok: false, error: 'unauthorized' });
  }
  const origin = siteOrigin(env, new URL(request.url).origin, { warn: true });
  const slug = env.CLINIC_SLUG;
  const out = {
    ok: true, clinicNotices: { sent: 0, failed: 0 }, reminders: { sent: 0, failed: 0 }, reviews: { sent: 0, failed: 0 }, recalls: { sent: 0, failed: 0 }, summary: 'skipped',
  };
  const claim = (name, args) => callRpc(env, name, args).catch((err) => { console.error(name, safeMessage(err)); return null; });
  const unsubscribeUrl = (token) => `${origin}/wypis/#${token}`;

  // M1 ponowienie maila do recepcji (prośby „nowa” starsze niż 15 min, o których recepcja nie dostała maila)
  const notices = await claim('claim_clinic_notifications', { p_slug: slug, p_limit: MAX_PER_RUN });
  if (!notices?.ok) { out.ok = false; out.clinicNotices.error = 'claim'; } else {
    const clinic = clinicOf(notices, brand);
    await sendBatch(notices.items ?? [], out.clinicNotices, {
      label: 'Ponowienie maila do recepcji',
      build: (item) => {
        if (!notices.to) throw new Error('brak adresu recepcji');
        const m = requestClinicEmail({ clinic, location: item.location ?? {}, brand, panelUrl: `${origin}/panel/` });
        return send(mailer, { fromName: clinic.name, to: notices.to, ...m });
      },
      release: (item) => callRpc(env, 'release_clinic_notification', { p_slug: slug, p_id: item.id }),
    });
  }

  // M4 przypomnienia o wizycie
  const reminders = await claim('claim_reminders', { p_slug: slug, p_limit: MAX_PER_RUN });
  if (!reminders?.ok) { out.ok = false; out.reminders.error = 'claim'; } else {
    const clinic = clinicOf(reminders, brand);
    await sendBatch(reminders.items ?? [], out.reminders, {
      label: 'Przypomnienie',
      build: (item) => {
        const req = { ...item.request, name: item.request?.name ?? item.name };
        const m = appointmentEmail({ kind: 'reminder', request: req, clinic, brand });
        return send(mailer, { fromName: clinic.name, to: item.to, ...m });
      },
      release: (item) => callRpc(env, 'release_reminder', { p_slug: slug, p_id: item.request?.id ?? item.id }),
    });
  }

  // M5 prośby o opinię
  const reviews = await claim('claim_review_requests', { p_slug: slug, p_limit: MAX_PER_RUN });
  if (!reviews?.ok) { out.ok = false; out.reviews.error = 'claim'; } else {
    const clinic = clinicOf(reviews, brand);
    await sendBatch(reviews.items ?? [], out.reviews, {
      label: 'Prośba o opinię',
      build: (item) => {
        if (!TOKEN_RE.test(item.token ?? '')) throw new Error('zły token');
        const m = reviewEmail({ name: item.name, clinic, brand, reviewUrl: `${origin}/opinia/`, unsubscribeUrl: unsubscribeUrl(item.token) });
        return send(mailer, { fromName: clinic.name, to: item.to, ...m });
      },
      release: (item) => callRpc(env, 'release_review_request', { p_slug: slug, p_id: item.id }),
    });
  }

  // M6 przypomnienia o przeglądzie
  const recalls = await claim('claim_recalls', { p_slug: slug, p_limit: MAX_PER_RUN });
  if (!recalls?.ok) { out.ok = false; out.recalls.error = 'claim'; } else {
    const clinic = clinicOf(recalls, brand);
    await sendBatch(recalls.items ?? [], out.recalls, {
      label: 'Przypomnienie o przeglądzie',
      build: (item) => {
        if (!TOKEN_RE.test(item.token ?? '')) throw new Error('zły token');
        const m = recallEmail({
          name: item.name, months: item.months, clinic, location: item.location, brand,
          requestUrl: `${origin}/#termin`, unsubscribeUrl: unsubscribeUrl(item.token),
        });
        return send(mailer, { fromName: clinic.name, to: item.to, ...m });
      },
      release: (item) => callRpc(env, 'release_recall', { p_slug: slug, p_patient: item.patient_id }),
    });
  }

  // M7 podsumowanie miesiąca
  const summary = await claim('claim_summary', { p_slug: slug });
  if (!summary?.ok) {
    out.ok = false;
    out.summary = 'error';
  } else if (summary.due) {
    try {
      const m = summaryEmail({ summary, brand, panelUrl: `${origin}/panel/` });
      out.summary = await send(mailer, { fromName: clinicOf(summary, brand).name, to: summary.to, ...m });
    } catch (err) {
      console.error('Podsumowanie', safeMessage(err));
      out.summary = 'failed';
      await callRpc(env, 'release_summary', { p_slug: slug }).catch(() => {});
    }
  }

  return reply(out.ok ? 200 : 502, out);
}

// ——— router ———

const ROUTES = {
  request: handleRequest,
  confirm: handleConfirm,
  unsubscribe: handleUnsubscribe,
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
  if (!hostAllowed(context.request.url, context.env)) return reply(403, { ok: false, error: 'forbidden' });
  if (context.request.method !== 'POST') return methodNotAllowed();
  return handler(context, { brand, mailer: mailer ?? createMailer(context.env, { connect }) });
}
