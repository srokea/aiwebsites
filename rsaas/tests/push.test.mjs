// Testy powiadomień push bez sieci: szyfrowanie (wektor z RFC 8291), JWT VAPID (RFC 8292), treść bez danych gościa,
// obsługa 404/410, wyzwalanie po rezerwacji i zapytaniu (context.waitUntil), service worker.
// Uruchom: node --test rsaas/tests/push.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, hkdfSync, createDecipheriv, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { b64uEncode, b64uDecode, encryptPayload, vapidAuthorization, validVapidKeys, sendWebPush } from '../server/webpush.js';
import { reservationPush, inquiryPush } from '../server/push-messages.js';
import { pushEnabled, notifyStaff, inBackground } from '../server/push.js';
import { handleApi } from '../server/api.js';

const subtle = webcrypto.subtle;

// ——— pomocnicze ———

async function vapidPair() {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  return { publicKey: b64uEncode(pub), privateKey: jwk.d, cryptoPublic: pair.publicKey };
}

/** Urządzenie odbiorcy: klucze subskrypcji + odszyfrowanie niezależną implementacją (node:crypto, RFC 8188/8291). */
function device() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = webcrypto.getRandomValues(new Uint8Array(16));
  const sub = { p256dh: b64uEncode(ecdh.getPublicKey()), auth: b64uEncode(authSecret) };
  sub.decrypt = (body) => decrypt(body, ecdh, authSecret);
  return sub;
}

function decrypt(body, ecdh, authSecret) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  assert.equal(buf.readUInt32BE(16), 4096, 'rs');
  const idlen = buf[20];
  assert.equal(idlen, 65, 'idlen');
  const asPublic = buf.subarray(21, 21 + idlen);
  const ct = buf.subarray(21 + idlen);
  const uaPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync('sha256', secret, Buffer.from(authSecret), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'separator ostatniego rekordu');
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

// ——— szyfrowanie: RFC 8291, dodatek A ———

test('RFC 8291 dodatek A: ten sam wektor testowy co w specyfikacji', async () => {
  const asPrivate = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const asPublic = b64uDecode('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const privateKey = await subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: asPrivate, x: b64uEncode(asPublic.slice(1, 33)), y: b64uEncode(asPublic.slice(33)),
  }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const body = await encryptPayload({
    payload: new TextEncoder().encode('When I grow up, I want to be a watermelon'),
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { ephemeral: { publicKey: asPublic, privateKey }, salt: b64uDecode('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64uEncode(body),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('szyfrowanie: odbiorca odszyfruje (niezależna implementacja), polskie znaki, każda wiadomość z inną solą i kluczem', async () => {
  const dev = device();
  const text = JSON.stringify({ title: 'Nowa rezerwacja', body: 'śr 9.12, 19:00, 4 os. — łódź' });
  const a = await encryptPayload({ payload: new TextEncoder().encode(text), ...dev });
  const b = await encryptPayload({ payload: new TextEncoder().encode(text), ...dev });
  assert.equal(dev.decrypt(a), text);
  assert.equal(dev.decrypt(b), text);
  assert.notEqual(b64uEncode(a), b64uEncode(b));
});

test('szyfrowanie: zły klucz odbiorcy i za długa treść są odrzucone', async () => {
  const dev = device();
  await assert.rejects(encryptPayload({ payload: new Uint8Array(3), p256dh: 'AAAA', auth: dev.auth }));
  await assert.rejects(encryptPayload({ payload: new Uint8Array(3), p256dh: dev.p256dh, auth: 'AAAA' }));
  await assert.rejects(encryptPayload({ payload: new Uint8Array(5000), ...dev }));
});

// ——— VAPID ———

test('VAPID: JWT ES256 z aud ze źródła endpointu, exp < 24 h, poprawny podpis i klucz w nagłówku', async () => {
  const v = await vapidPair();
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const header = await vapidAuthorization({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc?x=1', subject: 'mailto:agencja@example.com',
    publicKey: v.publicKey, privateKey: v.privateKey, now,
  });
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  assert.ok(m, header);
  const [, h, c, sig, k] = m;
  assert.equal(k, v.publicKey);
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:agencja@example.com');
  assert.ok(claims.exp > now / 1000 && claims.exp - now / 1000 <= 24 * 3600);
  assert.equal(b64uDecode(sig).length, 64, 'podpis r‖s, 64 bajty');
  const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.cryptoPublic, b64uDecode(sig), new TextEncoder().encode(`${h}.${c}`));
  assert.equal(ok, true);
  const bad = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.cryptoPublic, b64uDecode(sig), new TextEncoder().encode(`${h}.${c}x`));
  assert.equal(bad, false);
});

test('VAPID: walidacja kluczy i włączenie funkcji (brak/zła konfiguracja = wyłączone)', async () => {
  const v = await vapidPair();
  assert.equal(validVapidKeys(v.publicKey, v.privateKey), true);
  assert.equal(validVapidKeys('abc', v.privateKey), false);
  assert.equal(validVapidKeys(v.publicKey, 'abc'), false);
  assert.equal(validVapidKeys(undefined, undefined), false);
  const env = { VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey, VAPID_SUBJECT: 'mailto:agencja@example.com' };
  assert.equal(pushEnabled(env), true);
  assert.equal(pushEnabled({ ...env, VAPID_SUBJECT: 'agencja@example.com' }), false, 'subject musi mieć mailto: albo https:');
  assert.equal(pushEnabled({ ...env, VAPID_PRIVATE_KEY: '' }), false);
  assert.equal(pushEnabled({}), false);
  assert.equal(pushEnabled(undefined), false);
});

// ——— treść powiadomień ———

test('treść: rezerwacja i zapytanie po polsku, tylko termin i liczba osób', () => {
  const r = reservationPush({ id: 'x', date: '2026-12-14', time: '19:00', party_size: 4, guest_name: 'Jan Kowalski', guest_phone: '+48600100200' });
  assert.equal(r.title, 'Nowa rezerwacja');
  assert.equal(r.body, 'pon 14.12, 19:00, 4 os.');
  assert.equal(r.url, '/panel/#widok=dzien&dzien=2026-12-14');
  assert.equal(reservationPush({ date: '2026-12-13', time: '12:30', party_size: 2 }).body, 'niedz 13.12, 12:30, 2 os.');
  const g = inquiryPush({ kind: 'group', date: '2026-12-20', party_size: 15 });
  assert.deepEqual([g.title, g.body, g.url], ['Nowe zapytanie o grupę', '15 os. na 20.12', '/panel/#widok=zapytania']);
  assert.equal(inquiryPush({ kind: 'exclusive', date: '2026-12-05', party_size: 40 }).title, 'Nowe zapytanie o lokal na wyłączność');
});

test('treść: żadnych danych osobowych, nawet gdy wpadną do obiektu; zły format → ogólny tekst', () => {
  const pii = { guest_name: 'Zofia Wiśniewska', guest_phone: '+48 601 234 567', guest_email: 'zofia@example.com', message: 'uczulenie na orzechy', comment: 'urodziny' };
  const all = JSON.stringify([
    reservationPush({ date: '2026-12-14', time: '19:00', party_size: 4, ...pii }),
    inquiryPush({ kind: 'group', date: '2026-12-20', party_size: 15, ...pii }),
    reservationPush({ date: 'Zofia Wiśniewska', time: 'zofia@example.com', party_size: '601234567', ...pii }),
    inquiryPush({ kind: 'group', date: '<script>', party_size: -1, ...pii }),
    reservationPush(null), inquiryPush(undefined),
  ]);
  for (const secret of ['Zofia', 'Wiśniewska', '601', 'example.com', 'orzech', 'urodziny', 'script']) {
    assert.ok(!all.includes(secret), `w treści push jest „${secret}”`);
  }
  assert.equal(reservationPush({ date: '2026-02-30', time: '19:00', party_size: 2 }).body, 'Szczegóły w panelu.');
});

// ——— wysyłka, 404/410, raport do bazy ———

const REALFETCH = globalThis.fetch;
let calls; let pushStatus; let rpc;
const ENV_BASE = { RESTAURANT_SLUG: 'alticcio', SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test', TURNSTILE_SECRET_KEY: 't', CRON_SECRET: 'c'.repeat(40) };
let ENV; let devices;

beforeEach(async () => {
  const v = await vapidPair();
  ENV = { ...ENV_BASE, VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey, VAPID_SUBJECT: 'mailto:agencja@example.com' };
  devices = [device(), device(), device()];
  calls = []; pushStatus = () => 201; rpc = {};
  rpc.push_targets = () => devices.map((d, i) => ({ endpoint: `https://push.example.test/dev/${i}`, p256dh: d.p256dh, auth: d.auth }));
  globalThis.fetch = async (url, init) => {
    url = String(url);
    calls.push({ url, init });
    if (url.includes('turnstile')) return Response.json({ success: true });
    if (url.includes('/rest/v1/rpc/')) {
      const name = url.split('/rpc/')[1];
      const out = typeof rpc[name] === 'function' ? rpc[name](JSON.parse(init.body)) : rpc[name];
      return new Response(JSON.stringify(out ?? {}), { status: 200 });
    }
    if (url.startsWith('https://push.example.test/')) {
      const s = pushStatus(url);
      if (s instanceof Error) throw s;
      return new Response(null, { status: s });
    }
    throw new Error(`nieoczekiwany fetch ${url}`);
  };
});
afterEach(() => { globalThis.fetch = REALFETCH; });

const pushCalls = () => calls.filter((c) => c.url.startsWith('https://push.example.test/'));
const rpcCalls = (name) => calls.filter((c) => c.url.endsWith(`/rpc/${name}`)).map((c) => JSON.parse(c.init.body));
const quiet = async (fn) => { const o = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = o; } };

test('notifyStaff: każde urządzenie dostaje odszyfrowywalną wiadomość z nagłówkami VAPID; last_ok_at zgłoszone do bazy', async () => {
  const out = await notifyStaff(ENV, reservationPush({ date: '2026-12-14', time: '19:00', party_size: 4 }));
  assert.deepEqual(out, { sent: 3, removed: 0, failed: 0 });
  assert.equal(pushCalls().length, 3);
  pushCalls().forEach((c) => {
    const i = Number(c.url.split('/').pop());
    assert.equal(c.init.headers['content-encoding'], 'aes128gcm');
    assert.match(c.init.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    assert.ok(Number(c.init.headers.ttl) > 0);
    assert.equal(JSON.parse(devices[i].decrypt(c.init.body)).body, 'pon 14.12, 19:00, 4 os.');
  });
  const [report] = rpcCalls('push_report');
  assert.deepEqual(report, { p_slug: 'alticcio', p_ok: ['https://push.example.test/dev/0', 'https://push.example.test/dev/1', 'https://push.example.test/dev/2'], p_gone: [] });
  assert.equal(rpcCalls('push_targets')[0].p_slug, 'alticcio');
});

test('notifyStaff: 404 i 410 → subskrypcja usunięta w bazie; 500 i błąd sieci → zostaje, nic nie rzuca', async () => {
  const dead = (u) => u.endsWith('/0') ? 410 : u.endsWith('/1') ? 404 : 500;
  pushStatus = dead;
  const out = await quiet(() => notifyStaff(ENV, inquiryPush({ kind: 'group', date: '2026-12-20', party_size: 15 })));
  assert.deepEqual(out, { sent: 0, removed: 2, failed: 1 });
  const [report] = rpcCalls('push_report');
  assert.deepEqual(report.p_gone, ['https://push.example.test/dev/0', 'https://push.example.test/dev/1']);
  assert.deepEqual(report.p_ok, []);

  calls = []; pushStatus = () => new Error('sieć padła');
  const out2 = await quiet(() => notifyStaff(ENV, inquiryPush({ kind: 'group', date: '2026-12-20', party_size: 15 })));
  assert.deepEqual(out2, { sent: 0, removed: 0, failed: 3 });
  assert.equal(rpcCalls('push_report').length, 0, 'same porażki przejściowe: bez raportu, subskrypcje zostają');
});

test('notifyStaff: bez kluczy VAPID funkcja wyłączona — zero połączeń; błąd bazy nie rzuca', async () => {
  const out = await notifyStaff({ ...ENV, VAPID_PRIVATE_KEY: undefined }, reservationPush({ date: '2026-12-14', time: '19:00', party_size: 4 }));
  assert.deepEqual(out, { sent: 0, removed: 0, failed: 0 });
  assert.equal(calls.length, 0);
  globalThis.fetch = async () => { throw new Error('baza leży'); };
  const out2 = await quiet(() => notifyStaff(ENV, reservationPush({ date: '2026-12-14', time: '19:00', party_size: 4 })));
  assert.deepEqual(out2, { sent: 0, removed: 0, failed: 0 });
});

test('sendWebPush: wynik ok / gone / failed, endpoint nie trafia do logu', async () => {
  const dev = device();
  const v = await vapidPair();
  const vapid = { subject: 'mailto:a@example.com', publicKey: v.publicKey, privateKey: v.privateKey };
  const sub = { endpoint: 'https://push.example.test/secret-endpoint-xyz', ...dev };
  const run = (status) => sendWebPush({ subscription: sub, message: { title: 't' }, vapid, fetchImpl: async () => new Response(null, { status }) });
  assert.equal(await run(201), 'ok');
  assert.equal(await run(410), 'gone');
  assert.equal(await run(404), 'gone');
  const logged = [];
  const orig = console.error; console.error = (...a) => logged.push(a.join(' '));
  try {
    assert.equal(await run(429), 'failed');
    assert.equal(await run(500), 'failed');
    assert.equal(await sendWebPush({ subscription: { ...sub, p256dh: 'zly' }, message: {}, vapid, fetchImpl: async () => { throw new Error('nie wolno'); } }), 'failed');
  } finally { console.error = orig; }
  assert.ok(!logged.join('\n').includes('secret-endpoint-xyz'));
});

// ——— wyzwalanie z /api/reserve i /api/inquiry ———

const ORIGIN = 'https://alticcio.pl';
const post = (path, body) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) });
const mailer = { channel: 'test', mails: [], async send(m) { this.mails.push(m); } };
const reserveBody = () => ({
  requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', date: '2026-12-14', time: '19:00', party: 4, duration: 120,
  name: 'Zofia Wiśniewska', phone: '601 234 567', email: 'zofia@example.com', comment: 'urodziny', acceptedRules: true, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', // sekret-ok
});
const reserveOk = (created = true) => ({
  ok: true, created, cancel_token: 'ab'.repeat(32), cancel_min_before: 120,
  restaurant: { name: 'Alticcio', address: 'Hala Targowa', phone: '531 122 360' },
  reservation: { id: 'r1', date: '2026-12-14', time: '19:00', end_time: '21:00', starts_at: '2026-12-14T18:00:00+00:00', ends_at: '2026-12-14T20:00:00+00:00', duration_min: 120, revision: 1, lang: 'pl', party_size: 4, guest_name: 'Zofia Wiśniewska' },
});

function context(request, env = ENV) {
  const pending = [];
  return { request, env, pending, waitUntil: (p) => pending.push(p) };
}

test('/api/reserve: odpowiedź wraca przed wysyłką push (waitUntil), push leci po zapisie i nie zawiera danych gościa', async () => {
  rpc.create_reservation = reserveOk();
  const ctx = context(post('/api/reserve', reserveBody()));
  const res = await handleApi(ctx, { brand: {}, mailer });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  assert.equal(ctx.pending.length, 1, 'push zlecony przez waitUntil');
  await Promise.all(ctx.pending);
  assert.equal(pushCalls().length, 3);
  const text = devices[0].decrypt(pushCalls().find((c) => c.url.endsWith('/0')).init.body);
  assert.equal(JSON.parse(text).body, 'pon 14.12, 19:00, 4 os.');
  for (const secret of ['Zofia', 'Wiśniewska', '601', 'example.com', 'urodziny']) assert.ok(!text.includes(secret), secret);
});

test('gość odwołał albo zmienił termin: push raz, bez danych gościa; brak funkcji w bazie nie wywraca', async () => {
  const reservation = { ...reserveOk().reservation };
  rpc.claim_guest_cancel_push = { ok: true, reservation };
  let ctx = context(post('/api/cancelled', { token: 'ab'.repeat(32) }));
  assert.equal((await handleApi(ctx, { brand: {}, mailer })).status, 200);
  await Promise.all(ctx.pending);
  const read = () => devices[0].decrypt(pushCalls().find((c) => c.url.endsWith('/0')).init.body);
  assert.deepEqual([JSON.parse(read()).title, JSON.parse(read()).body], ['Gość odwołał rezerwację', 'pon 14.12, 19:00, 4 os.']);
  assert.ok(!read().includes('Zofia'));

  calls = [];
  rpc.claim_guest_cancel_push = { ok: false, error: 'not_found' };      // drugi raz albo obcy token
  ctx = context(post('/api/cancelled', { token: 'ab'.repeat(32) }));
  assert.equal((await handleApi(ctx, { brand: {}, mailer })).status, 404);
  assert.equal(ctx.pending.length + pushCalls().length, 0);

  calls = [];
  rpc.change_reservation_by_token = { ok: true, reservation, restaurant: reserveOk().restaurant, cancel_min_before: 120 };
  ctx = context(post('/api/change', { token: 'ab'.repeat(32), date: '2026-12-14', time: '19:00', party: 4, duration: 120 }));
  const res = await handleApi(ctx, { brand: {}, mailer });
  assert.equal(res.status, 200);
  await Promise.all(ctx.pending);
  assert.equal(JSON.parse(read()).title, 'Gość zmienił termin');
});

test('/api/reserve: ponowiona wysyłka (created: false) nie wysyła push drugi raz', async () => {
  rpc.create_reservation = reserveOk(false);
  const ctx = context(post('/api/reserve', reserveBody()));
  const res = await handleApi(ctx, { brand: {}, mailer });
  assert.equal(res.status, 200);
  await Promise.all(ctx.pending);
  assert.equal(pushCalls().length, 0);
  assert.equal(rpcCalls('push_targets').length, 0);
});

test('/api/reserve: serwer push leży albo zwraca 500 — rezerwacja i tak przechodzi (200)', async () => {
  rpc.create_reservation = reserveOk();
  pushStatus = () => 500;
  const ctx = context(post('/api/reserve', reserveBody()));
  const res = await quiet(async () => { const r = await handleApi(ctx, { brand: {}, mailer }); await Promise.all(ctx.pending); return r; });
  assert.equal(res.status, 200);

  globalThis.fetch = async (url, init) => {
    if (String(url).includes('turnstile')) return Response.json({ success: true });
    if (String(url).endsWith('/rpc/create_reservation')) return new Response(JSON.stringify(reserveOk()), { status: 200 });
    throw new Error('wszystko inne leży');
  };
  const ctx2 = context(post('/api/reserve', reserveBody()));
  const res2 = await quiet(async () => { const r = await handleApi(ctx2, { brand: {}, mailer }); await Promise.all(ctx2.pending); return r; });
  assert.equal(res2.status, 200);
});

test('/api/reserve bez kluczy VAPID: rezerwacja działa, push nie rusza (zero zapytań o urządzenia)', async () => {
  rpc.create_reservation = reserveOk();
  const ctx = context(post('/api/reserve', reserveBody()), ENV_BASE);
  const res = await handleApi(ctx, { brand: {}, mailer });
  assert.equal(res.status, 200);
  await Promise.all(ctx.pending);
  assert.equal(rpcCalls('push_targets').length, 0);
});

test('/api/inquiry: push „Nowe zapytanie o grupę” bez danych gościa; powtórka (created: false) bez push', async () => {
  const body = { requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', kind: 'group', date: '2026-12-20', time: '19:00', party: 15, name: 'Firma Sekret', phone: '600 100 200', email: 'firma@example.com', message: 'wigilia firmowa', lang: 'pl', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }; // sekret-ok
  rpc.create_inquiry = {
    ok: true, created: true, notify_email: 'szef@alticcio.pl', restaurant: { name: 'Alticcio', address: 'x', phone: '1' },
    inquiry: { id: 'i1', kind: 'group', date: '2026-12-20', time: '19:00', party_size: 15, guest_name: 'Firma Sekret', guest_phone: '+48600100200', guest_email: 'firma@example.com', message: 'wigilia firmowa', lang: 'pl' },
  };
  const ctx = context(post('/api/inquiry', body));
  const res = await handleApi(ctx, { brand: {}, mailer });
  assert.equal(res.status, 200);
  await Promise.all(ctx.pending);
  const msg = JSON.parse(devices[1].decrypt(pushCalls().find((c) => c.url.endsWith('/1')).init.body));
  assert.deepEqual([msg.title, msg.body, msg.url], ['Nowe zapytanie o grupę', '15 os. na 20.12', '/panel/#widok=zapytania']);
  assert.ok(!JSON.stringify(msg).includes('Sekret'));

  calls = []; rpc.create_inquiry = { ok: true, created: false };
  const ctx2 = context(post('/api/inquiry', body));
  await handleApi(ctx2, { brand: {}, mailer });
  await Promise.all(ctx2.pending);
  assert.equal(pushCalls().length, 0);
});

test('inBackground: bez waitUntil praca i tak się wykona; błąd nie ucieka', async () => {
  let done = false;
  await inBackground({}, (async () => { done = true; })());
  assert.equal(done, true);
  await inBackground({}, Promise.reject(new Error('x')));
});

// ——— /api/push-config ———

test('/api/push-config: klucz publiczny gdy włączone; enabled: false gdy brak kluczy; tylko POST z własnej strony', async () => {
  const res = await handleApi({ request: post('/api/push-config', {}), env: ENV }, { mailer });
  assert.deepEqual(await res.json(), { ok: true, enabled: true, publicKey: ENV.VAPID_PUBLIC_KEY });
  const off = await handleApi({ request: post('/api/push-config', {}), env: ENV_BASE }, { mailer });
  assert.deepEqual(await off.json(), { ok: true, enabled: false });
  assert.ok(!JSON.stringify(await (await handleApi({ request: post('/api/push-config', {}), env: ENV }, { mailer })).text()).includes(ENV.VAPID_PRIVATE_KEY));
  const foreign = new Request(`${ORIGIN}/api/push-config`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal((await handleApi({ request: foreign, env: ENV }, { mailer })).status, 403);
  assert.equal((await handleApi({ request: new Request(`${ORIGIN}/api/push-config`), env: ENV }, { mailer })).status, 405);
});

// ——— service worker ———

function loadSw() {
  const listeners = {};
  const shown = []; const opened = []; const posted = [];
  let windows = [];
  const self = {
    registration: { scope: 'https://alticcio.pl/panel/', showNotification: async (title, opts) => { shown.push({ title, opts }); } },
    clients: {
      claim: async () => {}, matchAll: async () => windows, openWindow: async (u) => { opened.push(u); },
    },
    skipWaiting: () => {},
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  vm.runInNewContext(readFileSync(new URL('../client/sw/panel-sw.js', import.meta.url), 'utf8'), { self, URL, URLSearchParams, JSON, Promise, console });
  const fire = async (type, ev) => { const waits = []; await listeners[type]({ ...ev, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return { self, listeners, shown, opened, posted, fire, setWindows: (w) => { windows = w; } };
}

test('sw: push pokazuje powiadomienie z treści; zepsuta treść i brak treści też (iOS wymaga powiadomienia)', async () => {
  const sw = loadSw();
  await sw.fire('push', { data: { json: () => ({ title: 'Nowa rezerwacja', body: 'pon 14.12, 19:00, 4 os.', url: '/panel/#widok=dzien&dzien=2026-12-14' }) } });
  assert.equal(sw.shown[0].title, 'Nowa rezerwacja');
  assert.equal(sw.shown[0].opts.body, 'pon 14.12, 19:00, 4 os.');
  assert.equal(sw.shown[0].opts.icon, 'https://alticcio.pl/panel/icon-192.png');
  assert.equal(sw.shown[0].opts.data.url, '/panel/#widok=dzien&dzien=2026-12-14');
  await sw.fire('push', { data: { json: () => { throw new Error('nie json'); } } });
  await sw.fire('push', {});
  assert.equal(sw.shown.length, 3);
  assert.equal(sw.shown[2].title, 'Panel rezerwacji');
});

test('sw: kliknięcie otwiera panel na właściwej zakładce; adres spoza /panel/ jest ignorowany', async () => {
  const sw = loadSw();
  const closed = [];
  const click = (url) => sw.fire('notificationclick', { notification: { close: () => closed.push(1), data: { url } } });

  await click('/panel/#widok=zapytania');
  assert.equal(sw.opened.at(-1), 'https://alticcio.pl/panel/#widok=zapytania', 'brak okna → otwiera nowe');
  await click('https://evil.example/panel/');
  assert.equal(sw.opened.at(-1), 'https://alticcio.pl/panel/', 'obcy adres → sam panel');
  await click('/inne/');
  assert.equal(sw.opened.at(-1), 'https://alticcio.pl/panel/');
  await click('/panel/../admin');
  assert.equal(sw.opened.at(-1), 'https://alticcio.pl/panel/');

  const win = { url: 'https://alticcio.pl/panel/', focus: async () => { win.focused = true; }, postMessage: (m) => sw.posted.push(m) };
  sw.setWindows([win]);
  await click('/panel/#widok=dzien&dzien=2026-12-14');
  assert.equal(win.focused, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sw.posted.at(-1))), { type: 'rsaas-open', tab: 'dzien', date: '2026-12-14' });
  assert.equal(closed.length, 5);
});

test('sw: nie cache\'uje niczego i nie przechwytuje żądań', () => {
  const src = readFileSync(new URL('../client/sw/panel-sw.js', import.meta.url), 'utf8');
  assert.ok(!/\bcaches\b|addEventListener\(\s*['"]fetch['"]/.test(src.replace(/\/\/.*$/gm, '')), 'żadnego cache ani fetch handlera');
  assert.deepEqual(Object.keys(loadSw().listeners).sort(), ['activate', 'install', 'notificationclick', 'push']);
});
