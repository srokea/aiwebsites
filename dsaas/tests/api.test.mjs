// Testy DSaaS: router, /api/request, /api/confirm, /api/unsubscribe, /api/cron, treści maili M1-M7.
// Bez sieci: fetch do Turnstile i Supabase jest podmieniony, maile trafiają do atrapy.
// Uruchom: node --test dsaas/tests/api.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMailer } from '../../rsaas/server/mailer.js';
import { handleApi, send, isReservedAddress, hostAllowed, siteOrigin, hashIp } from '../server/api.js';
import {
  requestClinicEmail, requestPatientEmail, appointmentEmail, appointmentIcs, reviewEmail, recallEmail, summaryEmail,
} from '../server/emails.js';
import { CONSENT_VERSION, CONSENT_VERSION_MESSAGE, KIND_CODES, TIME_CODES, kindLabel, VISIT_KINDS } from '../client/options.js';

const ORIGIN = 'https://perfect-smile.pl';
const ENV = {
  CLINIC_SLUG: 'perfect-smile',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret',
  CRON_SECRET: 'c'.repeat(40),
};
const TOKEN = 'ab'.repeat(32);
const REQ_ID = '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b';
const LOC = { name: 'Perfect Smile Centrum', address: 'ul. Przykładowa 1, Bełchatów', phone: '727 535 444' };
const REQUEST = {
  id: 'aaaaaaaa-2222-4333-8444-555555555555', name: 'Anna K.', phone: '+48600100200', email: 'anna@poczta.pl', kind: 'leczenie',
  days: [1, 3], time_of_day: 'rano', revision: 0,
  appointment: { date: '2026-12-04', time: '10:30', end_time: '11:00', starts_at: '2026-12-04T09:30:00+00:00', ends_at: '2026-12-04T10:00:00+00:00', duration: 30, location: LOC },
};
const SECOND_PERSON = /(?<![\p{L}\d])(ty|twoj[\p{L}]*|wysłałeś|chcesz|możesz|masz)(?![\p{L}\d])/iu;
const FORBIDDEN = /promocj|rabat|zniżk|gratis|darmow|najlepsz|ofert|%|5 gwiazdek|nagrod|konkurs/i;

let calls; let rpc; let mails; let mailFail;
const realFetch = globalThis.fetch;
let turnstile;

beforeEach(() => {
  calls = []; mails = []; mailFail = () => false; rpc = { claim_clinic_notifications: { ok: true, items: [] } }; turnstile = true;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('turnstile')) return Response.json({ success: turnstile });
    const name = String(url).split('/rpc/')[1];
    const body = typeof rpc[name] === 'function' ? rpc[name](JSON.parse(init.body)) : rpc[name];
    return new Response(JSON.stringify(body ?? {}), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const mailer = {
  channel: 'test',
  async send(m) { mails.push(m); if (mailFail(m)) throw new Error('SMTP 550 anna@poczta.pl'); },
};
const post = (path, body, { origin = ORIGIN } = {}) => new Request(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(origin && { origin }) },
  body: JSON.stringify(body),
});
const api = async (req, env = ENV, extra = {}) => {
  const res = await handleApi({ request: req, env, ...extra }, { brand: { accent: '#123456' }, mailer });
  return { status: res.status, body: await res.json() };
};
const quiet = async (fn) => {
  const o = console.error; const logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  try { return { value: await fn(), logs }; } finally { console.error = o; }
};
const visible = (m) => `${m.subject}\n${m.text}\n${m.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ')}`;

const form = (over = {}) => ({
  requestId: REQ_ID, location: 'lok-1', kind: 'leczenie', days: [1, 3], timeOfDay: 'rano', name: 'Anna K.', phone: '600 100 200',
  email: 'Anna@Poczta.pl', recallConsent: true, reviewConsent: false, consentVersion: CONSENT_VERSION, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', ...over,
});
const created = (over = {}) => ({
  ok: true, created: true, notify_email: 'recepcja@gabinet.pl', clinic: { name: 'Perfect Smile' }, location: LOC,
  request: { ...REQUEST, appointment: null }, ...over,
});

// ——— router ———

test('router: 404, 405, __proto__, stara trasa /api/reserve', async () => {
  assert.equal((await api(new Request(`${ORIGIN}/api/nic`, { method: 'POST' }))).status, 404);
  assert.equal((await api(new Request(`${ORIGIN}/api/reserve`, { method: 'POST' }))).status, 404);
  assert.equal((await api(new Request(`${ORIGIN}/api/__proto__`, { method: 'POST' }))).status, 404);
  assert.equal((await api(new Request(`${ORIGIN}/api/constructor`, { method: 'POST' }))).status, 404);
  assert.equal((await api(new Request(`${ORIGIN}/api/request`))).status, 405);
  assert.equal((await api(new Request(`${ORIGIN}/api/cron`))).status, 405);
});

// ——— /api/request ———

test('request: dokładne argumenty RPC, slug z env, wersja zgody z serwera, klucz idempotencji Turnstile', async () => {
  rpc.create_request = created();
  const { status, body } = await api(post('/api/request', form({ slug: 'inna', p_consent_version: 'x' })));
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, email: 'queued' });
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    p_slug: 'perfect-smile', p_request_id: REQ_ID, p_location: 'lok-1', p_kind: 'leczenie', p_days: [1, 3], p_time_of_day: 'rano',
    p_name: 'Anna K.', p_phone: '+48600100200', p_email: 'anna@poczta.pl', p_recall_consent: true, p_review_consent: false,
    p_consent_version: CONSENT_VERSION, p_ip_hash: null,
  });
  assert.equal(calls[1].init.headers.apikey, 'sb_secret_test');
  const sentForm = calls[0].init.body;
  assert.equal(sentForm.get('idempotency_key'), REQ_ID);
  assert.equal(sentForm.get('secret'), 'turnstile-secret');
});

test('request: M1 bez imienia, telefonu i rodzaju; M2 bez rodzaju; kolejność M1, M2', async () => {
  rpc.create_request = created();
  await api(post('/api/request', form()));
  assert.equal(mails.length, 2);
  const [m1, m2] = mails;
  assert.equal(m1.to, 'recepcja@gabinet.pl');
  assert.equal(m1.subject, 'Nowa prośba o termin: Perfect Smile Centrum');
  assert.ok(m1.html.includes(`href="${ORIGIN}/panel/"`));
  for (const part of [m1.subject, m1.text, m1.html]) {
    assert.ok(!/Anna|600|\+48|anna@|leczenie|Leczenie|przegl/i.test(part), 'M1 bez danych pacjenta i rodzaju');
  }
  assert.equal(m2.to, 'anna@poczta.pl');
  assert.equal(m2.subject, 'Prośba o termin przyjęta: Perfect Smile');
  assert.ok(m2.text.includes('Dzień dobry.') && m2.text.includes('pon., śr.') && m2.text.includes('Rano (do 12:00)'));
  // e-mail niezweryfikowany: mail po formularzu nie niesie tekstu wpisanego przez nadawcę
  assert.ok(!m2.text.includes('Anna K.') && !m2.html.includes('Anna K.'));
  assert.ok(m2.text.includes('727 535 444') && m2.text.includes('Jeśli formularz został wysłany bez Państwa wiedzy'));
  for (const part of [m2.subject, m2.text, m2.html]) assert.ok(!/leczenie|Leczenie/.test(part), 'M2 bez rodzaju wizyty');
});

test('request: bez e-maila tylko M1, bez notify_email tylko M2, created:false bez maili', async () => {
  rpc.create_request = created();
  await api(post('/api/request', form({ email: undefined, recallConsent: false })));
  assert.deepEqual(mails.map((m) => m.to), ['recepcja@gabinet.pl']);

  mails = []; calls = [];
  rpc.create_request = created({ notify_email: null });
  const r = await api(post('/api/request', form()));
  assert.deepEqual(mails.map((m) => m.to), ['anna@poczta.pl']);
  assert.equal(r.body.email, 'queued');
  assert.ok(!calls.some((c) => c.url.endsWith('/mark_clinic_notified')), 'bez notify_email nie ma znacznika M1');

  mails = [];
  rpc.create_request = { ok: true, created: false };
  const again = await api(post('/api/request', form()));
  assert.deepEqual(again.body, { ok: true, replay: true });
  assert.equal(mails.length, 0);
});

test('request: kody błędów bazy, captcha, brak env', async () => {
  for (const [err, status, code] of [['invalid', 422, 'invalid'], ['busy', 429, 'busy'], ['disabled', 409, 'disabled'], ['cokolwiek', 422, 'invalid']]) {
    rpc.create_request = { ok: false, error: err };
    const r = await api(post('/api/request', form()));
    assert.equal(r.status, status, err);
    assert.equal(r.body.error, code, err);
  }
  // limit „osoby” wygląda dla klienta jak sukces, ale bez maili
  rpc.create_request = { ok: false, error: 'limit' };
  mails = [];
  const limited = await api(post('/api/request', form()));
  assert.equal(limited.status, 200);
  assert.deepEqual(limited.body, { ok: true, email: 'queued' });
  assert.equal(mails.length, 0);
  rpc.create_request = created();
  assert.deepEqual((await api(post('/api/request', form()))).body, limited.body, 'sukces i limit: identyczna odpowiedź');

  rpc.create_request = { ok: false, error: 'not_found' };
  assert.equal((await quiet(() => api(post('/api/request', form())))).value.status, 500);

  calls = []; turnstile = false;
  const cap = await api(post('/api/request', form()));
  assert.equal(cap.status, 403);
  assert.equal(cap.body.error, 'captcha');
  assert.ok(!calls.some((c) => c.url.includes('/rpc/')), 'bez RPC po nieudanym Turnstile');

  calls = [];
  for (const env of [{ ...ENV, CLINIC_SLUG: '' }, { ...ENV, SUPABASE_URL: undefined }, { ...ENV, SUPABASE_SECRET_KEY: undefined }, { ...ENV, TURNSTILE_SECRET_KEY: undefined }]) {
    assert.equal((await api(post('/api/request', form()), env)).status, 500);
  }
  assert.equal(calls.length, 0);
  assert.equal((await api(post('/api/request', form({ kind: 'x' })))).status, 400);
  assert.equal((await api(post('/api/request', form(), { origin: 'https://evil.example' }))).status, 403);
});

test('request: błąd M1 → 200, M2 i tak próbowany, bez znacznika M1; w logach brak adresu', async () => {
  rpc.create_request = created();
  mailFail = (m) => m.to === 'recepcja@gabinet.pl';
  const { value, logs } = await quiet(() => api(post('/api/request', form())));
  assert.equal(value.status, 200);
  assert.equal(value.body.email, 'queued');
  assert.deepEqual(mails.map((m) => m.to), ['recepcja@gabinet.pl', 'anna@poczta.pl']);
  assert.ok(logs.length > 0 && !logs.join('\n').includes('@poczta.pl'), 'log bez adresu');
  assert.ok(!calls.some((c) => c.url.endsWith('/mark_clinic_notified')), 'M1 nie wyszedł: bez znacznika (cron ponowi)');
});

test('request: po wysłaniu M1 znacznik clinic_notified_at (RPC mark_clinic_notified)', async () => {
  rpc.create_request = created();
  await api(post('/api/request', form()));
  const mark = calls.filter((c) => c.url.endsWith('/mark_clinic_notified')).map((c) => JSON.parse(c.init.body));
  assert.deepEqual(mark, [{ p_slug: 'perfect-smile', p_id: REQUEST.id }]);
  assert.equal(calls.findIndex((c) => c.url.endsWith('/mark_clinic_notified')) > calls.findIndex((c) => c.url.endsWith('/create_request')), true);
});

test('request: z context.waitUntil odpowiedź wraca przed wysyłką maili, maile idą w tle', async () => {
  rpc.create_request = created();
  const pending = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slowMailer = { channel: 'test', async send(m) { await gate; mails.push(m); } };
  const res = await handleApi({ request: post('/api/request', form()), env: ENV, waitUntil: (p) => pending.push(p) }, { brand: {}, mailer: slowMailer });
  assert.deepEqual(await res.json(), { ok: true, email: 'queued' });
  assert.equal(mails.length, 0, 'odpowiedź nie czeka na maile');
  assert.equal(pending.length, 1);
  release();
  await Promise.all(pending);
  assert.deepEqual(mails.map((m) => m.to), ['recepcja@gabinet.pl', 'anna@poczta.pl']);
});

test('request: skrót IP (sól IP_SALT albo slug), bez surowego adresu; brak nagłówka = null', async () => {
  rpc.create_request = created();
  const withIp = (env) => api(new Request(`${ORIGIN}/api/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.7' },
    body: JSON.stringify(form()),
  }), env);
  await withIp(ENV);
  const hash1 = JSON.parse(calls.find((c) => c.url.endsWith('/create_request')).init.body).p_ip_hash;
  assert.match(hash1, /^[0-9a-f]{64}$/);
  assert.equal(hash1, await hashIp('203.0.113.7', ENV));
  assert.equal(hash1, await hashIp(' 203.0.113.7 ', { CLINIC_SLUG: 'perfect-smile' }), 'bez IP_SALT sól = CLINIC_SLUG');
  assert.notEqual(hash1, await hashIp('203.0.113.7', { ...ENV, IP_SALT: 'inna-sol' }));
  assert.notEqual(hash1, await hashIp('203.0.113.8', ENV));
  assert.equal(await hashIp('', ENV), null);
  assert.equal(await hashIp(null, ENV), null);
  calls = [];
  await withIp({ ...ENV, IP_SALT: 'inna-sol' });
  assert.equal(JSON.parse(calls.find((c) => c.url.endsWith('/create_request')).init.body).p_ip_hash, await hashIp('203.0.113.7', { ...ENV, IP_SALT: 'inna-sol' }));
  assert.ok(!calls.some((c) => String(c.init?.body && typeof c.init.body === 'string' ? c.init.body : '').includes('203.0.113.7')), 'surowy IP nie idzie do Supabase');
});

test('request: odpowiedzi API mają x-content-type-options: nosniff, a fetch ma limit czasu', async () => {
  rpc.create_request = created();
  const res = await handleApi({ request: post('/api/request', form()), env: ENV }, { brand: {}, mailer });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.ok(c.init.signal instanceof AbortSignal, `brak signal: ${c.url}`);
  const notFound = await handleApi({ request: new Request(`${ORIGIN}/api/nic`, { method: 'POST' }), env: ENV }, { mailer });
  assert.equal(notFound.headers.get('x-content-type-options'), 'nosniff');
  const wrongMethod = await handleApi({ request: new Request(`${ORIGIN}/api/request`), env: ENV }, { mailer });
  assert.equal(wrongMethod.headers.get('x-content-type-options'), 'nosniff');
});

test('request: adresy zarezerwowane (@example.com i inne) → send nie wołany, email skipped', async () => {
  for (const a of ['a@example.com', 'a@example.org', 'a@example.net', 'a@x.test', 'a@x.example', 'a@x.invalid', 'a@x.localhost', 'A@EXAMPLE.COM']) {
    assert.ok(isReservedAddress(a), a);
  }
  for (const a of ['a@poczta.pl', 'a@myexample.com', 'a@example.com.pl', 'a@testowa.pl']) assert.ok(!isReservedAddress(a), a);
  assert.equal(await send({ send() { throw new Error('nie wolno'); } }, { to: 'x@example.com' }), 'skipped');

  rpc.create_request = created({ notify_email: 'recepcja@example.com' });
  const r = await api(post('/api/request', form({ email: 'anna@example.com' })));
  assert.deepEqual(r.body, { ok: true, email: 'queued' });
  assert.equal(mails.length, 0);
  assert.ok(calls.some((c) => c.url.endsWith('/mark_clinic_notified')), 'adres zarezerwowany: znacznik M1 ustawiony, cron nie ponawia');
});

test('mailer Resend: fetch z limitem czasu (AbortSignal)', async () => {
  let init;
  const m = createMailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'a@b.pl' }, { fetch: async (_url, i) => { init = i; return new Response('{}', { status: 200 }); } });
  await m.send({ fromName: 'X', to: 'anna@poczta.pl', subject: 's', text: 't', html: 'h' });
  assert.ok(init.signal instanceof AbortSignal);
});

// ——— /api/confirm ———

const confirmPayload = (over = {}) => ({ ok: true, to: 'anna@poczta.pl', name: 'Anna K.', clinic: { name: 'Perfect Smile' }, request: { ...REQUEST, revision: 0 }, ...over });

test('confirm: M3 z .ics (UID, SEQUENCE, bez imienia i rodzaju)', async () => {
  rpc.claim_confirmation = confirmPayload();
  const r = await api(post('/api/confirm', { token: TOKEN }));
  assert.deepEqual(r.body, { ok: true, email: 'sent' });
  assert.deepEqual(JSON.parse(calls[0].init.body), { p_slug: 'perfect-smile', p_token: TOKEN });
  const m = mails[0];
  assert.equal(m.subject, 'Wizyta pt., 4 grudnia, 10:30: Perfect Smile');
  assert.ok(m.text.includes('10:30–11:00') && m.text.includes('Zmiana albo odwołanie terminu: prosimy o telefon 727 535 444') && m.text.includes('W załączniku plik do kalendarza.'));
  assert.equal(m.attachments.length, 1);
  const ics = m.attachments[0];
  assert.equal(ics.filename, 'wizyta.ics');
  assert.match(ics.content, /UID:aaaaaaaa-2222-4333-8444-555555555555@perfect-smile\.pl\r\n/);
  assert.match(ics.content, /SEQUENCE:0\r\n/);
  assert.match(ics.content, /SUMMARY:Wizyta: Perfect Smile\r\n/);
  assert.ok(!/Anna|leczenie|Leczenie/.test(ics.content), '.ics bez imienia i rodzaju');
  assert.ok(!/leczenie|Leczenie/.test(m.text + m.html));
});

test('confirm: revision > 0 = „nowy termin”, SEQUENCE z revision', async () => {
  rpc.claim_confirmation = confirmPayload({ request: { ...REQUEST, revision: 2 } });
  await api(post('/api/confirm', { token: TOKEN }));
  assert.match(mails[0].subject, /^Nowy termin wizyty: pt\., 4 grudnia, 10:30/);
  assert.match(mails[0].attachments[0].content, /SEQUENCE:2\r\n/);
});

test('confirm: 409, 404, release przy błędzie maila, zły token bez wywołań', async () => {
  rpc.claim_confirmation = { ok: false, error: 'already_sent' };
  assert.equal((await api(post('/api/confirm', { token: TOKEN }))).status, 409);
  rpc.claim_confirmation = { ok: false, error: 'not_found' };
  assert.equal((await api(post('/api/confirm', { token: TOKEN }))).status, 404);
  rpc.claim_confirmation = { ok: false, error: 'cokolwiek' };
  assert.equal((await api(post('/api/confirm', { token: TOKEN }))).status, 404);

  calls = []; rpc.claim_confirmation = confirmPayload(); mailFail = () => true;
  const { value } = await quiet(() => api(post('/api/confirm', { token: TOKEN })));
  assert.deepEqual(value.body, { ok: true, email: 'failed' });
  assert.deepEqual(JSON.parse(calls.find((c) => c.url.endsWith('/release_confirmation')).init.body), { p_slug: 'perfect-smile', p_token: TOKEN });

  calls = [];
  assert.equal((await api(post('/api/confirm', { token: 'zly' }))).status, 400);
  assert.equal(calls.length, 0);
});

// ——— /api/unsubscribe ———

test('unsubscribe: 200, ponownie already, 404, 400 bez wywołań, 403 obcy origin', async () => {
  rpc.unsubscribe = { ok: true };
  const r = await api(post('/api/unsubscribe', { token: TOKEN }));
  assert.deepEqual(r.body, { ok: true });
  assert.deepEqual(JSON.parse(calls[0].init.body), { p_slug: 'perfect-smile', p_token: TOKEN });
  rpc.unsubscribe = { ok: true, already: true };
  assert.deepEqual((await api(post('/api/unsubscribe', { token: TOKEN }))).body, { ok: true, already: true });
  rpc.unsubscribe = { ok: false, error: 'not_found' };
  assert.equal((await api(post('/api/unsubscribe', { token: TOKEN }))).status, 404);

  calls = [];
  assert.equal((await api(post('/api/unsubscribe', { token: 'x' }))).status, 400);
  assert.equal((await api(post('/api/unsubscribe', {}))).status, 400);
  assert.equal((await api(post('/api/unsubscribe', { token: TOKEN }, { origin: 'https://evil.example' }))).status, 403);
  assert.equal(calls.length, 0);
});

// ——— /api/cron ———

const cronReq = (secret = ENV.CRON_SECRET) => new Request(`${ORIGIN}/api/cron`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } });
const T2 = 'cd'.repeat(32);
const T3 = 'ef'.repeat(32);

test('cron: zły albo brak sekretu → 401, krótki sekret w env → 500', async () => {
  assert.equal((await api(cronReq('zly'))).status, 401);
  assert.equal((await api(new Request(`${ORIGIN}/api/cron`, { method: 'POST' }))).status, 401);
  assert.equal((await quiet(() => api(cronReq('krotki'), { ...ENV, CRON_SECRET: 'krotki' }))).value.status, 500);
  assert.equal(calls.length, 0);
});

test('cron: cztery rodzaje wysyłek, linki, release przy porażce, brak adresów w logach', async () => {
  rpc.claim_reminders = { ok: true, clinic: { name: 'Perfect Smile' }, items: [
    { to: 'a@poczta.pl', name: 'Ala', request: { ...REQUEST, id: 'r1' } },
    { to: 'b@poczta.pl', name: 'Basia', request: { ...REQUEST, id: 'r2' } },
  ] };
  rpc.claim_review_requests = { ok: true, clinic: { name: 'Perfect Smile' }, items: [{ id: 'v1', to: 'c@poczta.pl', name: 'Celina', token: T2 }] };
  rpc.claim_recalls = { ok: true, clinic: { name: 'Perfect Smile' }, items: [
    { patient_id: 'p1', to: 'd@poczta.pl', name: 'Dorota', months: 6, location: { name: 'Centrum', phone: '727 535 444' }, token: T3 },
  ] };
  rpc.claim_summary = { ok: true, due: true, to: 'recepcja@gabinet.pl', month: '2026-10', clinic: 'Perfect Smile',
    totals: { requests: 10, scheduled: 6, done: 4, not_scheduled: 2, open: 2 }, by_location: [{ name: 'Centrum', requests: 10, scheduled: 6, done: 4 }],
    mails: { confirmations: 6, reminders: 5, reviews: 3, recalls: 1 }, consents_active: 7, unsubscribed: 1 };
  mailFail = (m) => m.to === 'b@poczta.pl';

  const { value, logs } = await quiet(() => api(cronReq()));
  assert.equal(value.status, 200);
  assert.deepEqual(value.body, { ok: true, clinicNotices: { sent: 0, failed: 0 }, reminders: { sent: 1, failed: 1 }, reviews: { sent: 1, failed: 0 }, recalls: { sent: 1, failed: 0 }, summary: 'sent' });
  assert.equal(mails.length, 5);
  const review = mails.find((m) => m.to === 'c@poczta.pl');
  assert.ok(review.text.includes(`${ORIGIN}/opinia/`) && review.text.includes(`${ORIGIN}/wypis/#${T2}`));
  const recall = mails.find((m) => m.to === 'd@poczta.pl');
  assert.ok(recall.text.includes(`${ORIGIN}/#termin`) && recall.text.includes(`${ORIGIN}/wypis/#${T3}`) && recall.text.includes('minęło 6 miesięcy'));
  assert.equal(mails.find((m) => m.to === 'a@poczta.pl').attachments, undefined, 'przypomnienie bez .ics');
  const summary = mails.find((m) => m.to === 'recepcja@gabinet.pl');
  assert.equal(summary.subject, 'Podsumowanie: październik 2026');
  const released = calls.filter((c) => c.url.endsWith('/release_reminder')).map((c) => JSON.parse(c.init.body));
  assert.deepEqual(released, [{ p_slug: 'perfect-smile', p_id: 'r2' }]);
  assert.ok(!/@poczta\.pl/.test(logs.join('\n')), 'logi bez adresów');
});

test('cron: ponowienie M1 dla próśb bez znacznika, release przy porażce, bez danych pacjenta', async () => {
  rpc.claim_clinic_notifications = { ok: true, clinic: { name: 'Perfect Smile' }, to: 'recepcja@gabinet.pl', items: [
    { id: 'n1', location: LOC },
    { id: 'n2', location: { name: 'Perfect Smile Osiedle', address: 'x', phone: '575 535 444' } },
  ] };
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_review_requests = { ok: true, items: [] };
  rpc.claim_recalls = { ok: true, items: [] };
  rpc.claim_summary = { ok: true, due: false };
  mailFail = (m) => m.subject.includes('Osiedle');
  const { value } = await quiet(() => api(cronReq()));
  assert.equal(value.status, 200);
  assert.deepEqual(value.body.clinicNotices, { sent: 1, failed: 1 });
  assert.deepEqual(JSON.parse(calls.find((c) => c.url.endsWith('/claim_clinic_notifications')).init.body), { p_slug: 'perfect-smile', p_limit: 10 });
  const sent = mails.find((m) => m.subject === 'Nowa prośba o termin: Perfect Smile Centrum');
  assert.equal(sent.to, 'recepcja@gabinet.pl');
  assert.ok(sent.html.includes(`href="${ORIGIN}/panel/"`));
  assert.ok(!/Anna|600|\+48|leczenie/i.test(sent.text), 'M1 bez danych pacjenta');
  const released = calls.filter((c) => c.url.endsWith('/release_clinic_notification')).map((c) => JSON.parse(c.init.body));
  assert.deepEqual(released, [{ p_slug: 'perfect-smile', p_id: 'n2' }]);

  // błąd claim → 502
  rpc.claim_clinic_notifications = { ok: false };
  assert.equal((await api(cronReq())).status, 502);
});

test('cron: porażka review, recall i podsumowania → odpowiednie release', async () => {
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_review_requests = { ok: true, items: [{ id: 'v1', to: 'c@poczta.pl', name: 'Celina', token: T2 }] };
  rpc.claim_recalls = { ok: true, items: [{ patient_id: 'p1', to: 'd@poczta.pl', name: 'Dorota', months: 6, location: LOC, token: T3 }] };
  rpc.claim_summary = { ok: true, due: true, to: 'r@gabinet.pl', month: '2026-10', clinic: 'PS', totals: {}, by_location: [], mails: {} };
  mailFail = () => true;
  const { value } = await quiet(() => api(cronReq()));
  assert.deepEqual([value.body.reviews.failed, value.body.recalls.failed, value.body.summary], [1, 1, 'failed']);
  const body = (n) => JSON.parse(calls.find((c) => c.url.endsWith(`/${n}`)).init.body);
  assert.deepEqual(body('release_review_request'), { p_slug: 'perfect-smile', p_id: 'v1' });
  assert.deepEqual(body('release_recall'), { p_slug: 'perfect-smile', p_patient: 'p1' });
  assert.deepEqual(body('release_summary'), { p_slug: 'perfect-smile' });
});

test('cron: błąd claim → 502; due:false → summary skipped; paczka maks. 10', async () => {
  rpc.claim_reminders = { ok: false };
  rpc.claim_review_requests = { ok: true, items: [] };
  rpc.claim_recalls = { ok: true, items: [] };
  rpc.claim_summary = { ok: true, due: false };
  const r = await api(cronReq());
  assert.equal(r.status, 502);
  assert.equal(r.body.ok, false);
  assert.equal(r.body.summary, 'skipped');

  mails = [];
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_review_requests = { ok: true, items: Array.from({ length: 15 }, (_, i) => ({ id: `v${i}`, to: `x${i}@poczta.pl`, name: 'X', token: T2 })) };
  const ok = await api(cronReq());
  assert.equal(ok.status, 200);
  assert.equal(ok.body.reviews.sent, 10);
  assert.equal(calls.find((c) => c.url.endsWith('/claim_review_requests')) && JSON.parse(calls.find((c) => c.url.endsWith('/claim_review_requests')).init.body).p_limit, 10);
});

test('cron: adresy zarezerwowane nie dostają maili ani nie liczą się jako wysłane', async () => {
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_review_requests = { ok: true, items: [{ id: 'v1', to: 'c@example.com', name: 'Celina', token: T2 }] };
  rpc.claim_recalls = { ok: true, items: [] };
  rpc.claim_summary = { ok: true, due: false };
  const r = await api(cronReq());
  assert.equal(mails.length, 0);
  assert.deepEqual(r.body.reviews, { sent: 0, failed: 0 });
});

// ——— treści maili ———

test('słownik zakazanych słów: M1-M7 bez reklamy, bez rodzaju wizyty', () => {
  const clinic = { name: 'Perfect Smile' };
  const all = [
    requestClinicEmail({ clinic, location: LOC, panelUrl: `${ORIGIN}/panel/` }),
    requestPatientEmail({ request: REQUEST, clinic, location: LOC }),
    appointmentEmail({ kind: 'confirmed', request: REQUEST, clinic }),
    appointmentEmail({ kind: 'changed', request: REQUEST, clinic }),
    appointmentEmail({ kind: 'reminder', request: REQUEST, clinic }),
    reviewEmail({ name: 'Ala', clinic, reviewUrl: `${ORIGIN}/opinia/`, unsubscribeUrl: `${ORIGIN}/wypis/#${TOKEN}` }),
    recallEmail({ name: 'Ala', months: 6, clinic, location: LOC, requestUrl: `${ORIGIN}/#termin`, unsubscribeUrl: `${ORIGIN}/wypis/#${TOKEN}` }),
    summaryEmail({ summary: { month: '2026-10', clinic: 'Perfect Smile', totals: { requests: 3 }, by_location: [], mails: {} }, panelUrl: `${ORIGIN}/panel/` }),
  ];
  for (const m of all) {
    assert.ok(!FORBIDDEN.test(visible(m)), `słowo zakazane w: ${m.subject}`);
    assert.ok(!SECOND_PERSON.test(visible(m)), `forma Ty w: ${m.subject}: ${visible(m).match(SECOND_PERSON)?.[0]}`);
    assert.ok(!/leczenie|Leczenie|ortodonc|implant/.test(m.text + m.html), `rodzaj wizyty w: ${m.subject}`);
    assert.ok(m.html.startsWith('<!doctype html>') && m.text.length > 20);
  }
  const rv = all[5];
  assert.ok(rv.text.includes('Nie będziemy o to przypominać.') && rv.text.includes('Rezygnacja z takich wiadomości:'));
});

test('options: kody rodzajów i pór, etykieta tylko dla znanych', () => {
  assert.deepEqual(KIND_CODES, ['przeglad', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'dziecko']);
  assert.deepEqual(TIME_CODES, ['rano', 'popoludnie', 'dowolna']);
  assert.equal(kindLabel('dziecko'), VISIT_KINDS.dziecko);
  for (const bad of ['__proto__', 'toString', 'x', null, 5]) assert.equal(kindLabel(bad), '');
});

test('escapowanie w mailach z danymi pacjenta', () => {
  const evil = '<script>alert(1)</script>';
  const m = appointmentEmail({ kind: 'confirmed', request: { ...REQUEST, name: evil }, clinic: { name: '<b>G</b>' } });
  assert.ok(!m.html.includes('<script>') && !m.html.includes('<b>G'));
  assert.ok(appointmentIcs({ request: { ...REQUEST, name: evil }, clinic: { name: 'G' }, host: 'x.pl' }).content.indexOf('script') === -1);
});


// ——— poprawki z review 9.12 ———

test('SITE_HOST: obcy host (pages.dev, Preview) → 403 bez wywołań; własna domena, localhost i brak zmiennej działają', async () => {
  const env = { ...ENV, SITE_HOST: 'perfectsmile.pl' };
  const at = (host, path = '/api/request', headers = {}) => new Request(`https://${host}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: `https://${host}`, ...headers }, body: JSON.stringify(form()),
  });
  rpc.create_request = created();
  const baseFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).includes('turnstile')
    ? Promise.resolve(Response.json({ success: true, hostname: 'perfectsmile.pl' })) : baseFetch(url, init));
  for (const host of ['perfect-smile.pages.dev', 'abc123.perfect-smile.pages.dev', 'perfectsmile.pl.evil.example']) {
    calls = [];
    const r = await api(at(host), env);
    assert.equal(r.status, 403, host);
    assert.equal(calls.length, 0, `bez wywołań dla ${host}`);
  }
  assert.equal((await api(at('perfect-smile.pages.dev', '/api/cron', { authorization: `Bearer ${ENV.CRON_SECRET}` }), env)).status, 403);
  assert.equal((await api(at('perfectsmile.pl'), env)).status, 200);
  assert.equal(hostAllowed('https://PerfectSmile.pl/api/request', env), true);
  assert.equal((await api(at('localhost'), env)).status, 200);
  assert.equal((await api(at('127.0.0.1'), env)).status, 200);
  assert.equal((await api(at('perfect-smile.pages.dev'), ENV)).status, 200, 'bez SITE_HOST jak dotąd');
  assert.equal(hostAllowed('https://www.perfectsmile.pl/', { SITE_HOST: 'perfectsmile.pl, www.perfectsmile.pl' }), true);
});

test('SITE_HOST: Turnstile z innego hosta (data.hostname) → captcha 403 bez RPC; z właściwego → OK', async () => {
  const env = { ...ENV, SITE_HOST: 'perfectsmile.pl' };
  rpc.create_request = created();
  for (const [hostname, status] of [['perfect-smile.pages.dev', 403], [undefined, 403], ['perfectsmile.pl', 200]]) {
    calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('turnstile')) return Response.json({ success: true, hostname });
      return new Response(JSON.stringify(created()), { status: 200 });
    };
    const r = await api(new Request('https://perfectsmile.pl/api/request', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://perfectsmile.pl' }, body: JSON.stringify(form()),
    }), env);
    assert.equal(r.status, status, String(hostname));
    if (status === 403) { assert.equal(r.body.error, 'captcha'); assert.ok(!calls.some((c) => c.url.includes('/rpc/'))); }
  }
  // bez SITE_HOST hostname nie ma znaczenia (RSaaS/Alticcio)
  globalThis.fetch = async (url) => (String(url).includes('turnstile')
    ? Response.json({ success: true, hostname: 'cokolwiek.example' }) : new Response(JSON.stringify(created()), { status: 200 }));
  assert.equal((await api(post('/api/request', form()))).status, 200);
});

test('SITE_URL: linki w mailach z crona; bez niej fallback na host żądania z ostrzeżeniem w logu', async () => {
  const items = [{ id: 'r1', to: 'x@poczta.pl', name: 'Anna', token: TOKEN, months: 6, patient_id: 'p1', location: LOC }];
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_review_requests = { ok: true, items };
  rpc.claim_recalls = { ok: true, items };
  rpc.claim_summary = { ok: true, due: false };
  const cron = (env) => api(new Request('https://runner.example/api/cron', { method: 'POST', headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } }), env);

  mails = [];
  await cron({ ...ENV, SITE_URL: 'https://perfectsmile.pl/cokolwiek?x=1' });
  assert.equal(mails.length, 2);
  for (const m of mails) {
    const all = m.text + m.html;
    assert.ok(all.includes(`https://perfectsmile.pl/wypis/#${TOKEN}`), 'wypis na SITE_URL');
    assert.ok(!all.includes('runner.example'), 'bez hosta crona');
  }

  mails = [];
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  try { await cron(ENV); } finally { console.warn = w; }
  assert.ok(mails.every((m) => (m.text + m.html).includes('https://runner.example/wypis/#')), 'fallback na host żądania');
  assert.equal(warns.length, 1);
  assert.match(warns[0], /SITE_URL/);

  assert.equal(siteOrigin({ SITE_URL: 'javascript:alert(1)' }, 'https://f.example'), 'https://f.example');
  assert.equal(siteOrigin({ SITE_URL: 'http://obcy.example' }, 'https://f.example'), 'https://f.example', 'http tylko dla localhost');
  assert.equal(siteOrigin({ SITE_URL: 'http://localhost:8788' }, 'https://f.example'), 'http://localhost:8788');
});

test('REVIEW_CONSENT_ENABLED: domyślnie serwer zeruje reviewConsent; po włączeniu zapisuje', async () => {
  rpc.create_request = created();
  await api(post('/api/request', form({ reviewConsent: true, recallConsent: false })));
  assert.equal(JSON.parse(calls[1].init.body).p_review_consent, false, 'wyłączone → false');
  for (const v of ['false', '', undefined]) {
    calls = [];
    await api(post('/api/request', form({ reviewConsent: true })), { ...ENV, REVIEW_CONSENT_ENABLED: v });
    assert.equal(JSON.parse(calls[1].init.body).p_review_consent, false, String(v));
  }
  calls = [];
  await api(post('/api/request', form({ reviewConsent: true })), { ...ENV, REVIEW_CONSENT_ENABLED: 'true' });
  assert.equal(JSON.parse(calls[1].init.body).p_review_consent, true, 'włączone → true');
  // zgoda na opinię bez e-maila nadal odrzucana składniowo
  calls = [];
  assert.equal((await api(post('/api/request', form({ reviewConsent: true, recallConsent: false, email: '' })))).status, 400);
});

test('consentVersion: zgodna → 200; stara, brak, nie-tekst → 409 z komunikatem, bez Turnstile i RPC', async () => {
  rpc.create_request = created();
  for (const bad of ['2026-10-v0', undefined, null, 5, '']) {
    calls = [];
    const r = await api(post('/api/request', form({ consentVersion: bad })));
    assert.equal(r.status, 409, String(bad));
    assert.equal(r.body.error, 'consent_version');
    assert.equal(r.body.message, 'Formularz się zmienił — odśwież stronę i wyślij jeszcze raz.');
    assert.equal(calls.length, 0);
  }
  assert.equal(CONSENT_VERSION_MESSAGE, 'Formularz się zmienił — odśwież stronę i wyślij jeszcze raz.');
  assert.equal((await api(post('/api/request', form()))).status, 200);
});

test('consent-texts: plik bieżącej wersji zawiera dokładną treść obu etykiet', async () => {
  const { readFile } = await import('node:fs/promises');
  const { RECALL_CONSENT_LABEL, REVIEW_CONSENT_LABEL } = await import('../client/options.js');
  const md = await readFile(new URL(`../consent-texts/${CONSENT_VERSION}.md`, import.meta.url), 'utf8');
  assert.ok(md.includes(RECALL_CONSENT_LABEL), 'etykieta przeglądu');
  assert.ok(md.includes(REVIEW_CONSENT_LABEL), 'etykieta opinii');
});

test('limit gabinetu (busy) ma osobny kod od limitu na dane osoby', async () => {
  rpc.create_request = { ok: false, error: 'busy' };
  const r = await api(post('/api/request', form()));
  assert.deepEqual([r.status, r.body], [429, { ok: false, error: 'busy' }]);
});
