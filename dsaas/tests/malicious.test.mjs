// Testy „złośliwego / nieostrożnego użytkownika” dla DSaaS: dziwne dane w formularzu i tokenach przez /api/*.
// Bez sieci: fetch do Turnstile i Supabase oraz wysyłka maili są podmienione. Reguły terminów i limitów pilnuje baza
// (supabase/tests/dsaas_test.sql); tu sprawdzamy, że API przekazuje dane tak, jak trzeba, i niczego nie wpuszcza po drodze.
// Uruchom: node --test dsaas/tests/malicious.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, parseRequest } from '../server/api.js';
import { appointmentEmail, requestPatientEmail } from '../server/emails.js';
import { cleanName } from '../../rsaas/server/http.js';
import { normalizePhone } from '../../rsaas/client/phone.js';
import { normalizeEmail } from '../../rsaas/client/email.js';
import { CONSENT_VERSION } from '../client/options.js';

const ORIGIN = 'https://perfect-smile.pl';
const ENV = {
  CLINIC_SLUG: 'perfect-smile',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret',
  CRON_SECRET: 'c'.repeat(40),
};
const TOKEN = 'ab'.repeat(32);
const LOC = { name: 'Perfect Smile Centrum', address: 'ul. Przykładowa 1', phone: '727 535 444' };
const REQUEST = {
  id: 'aaaaaaaa-2222-4333-8444-555555555555', name: 'Anna', revision: 0, days: [], time_of_day: 'dowolna',
  appointment: { date: '2026-12-04', time: '10:30', end_time: '11:00', starts_at: '2026-12-04T09:30:00+00:00', ends_at: '2026-12-04T10:00:00+00:00', location: LOC },
};

const valid = () => ({
  requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', location: 'lok-1', kind: 'przeglad', days: [1, 2], timeOfDay: 'dowolna',
  name: 'Anna', phone: '600 100 200', email: 'anna@poczta.pl', recallConsent: false, reviewConsent: false, consentVersion: CONSENT_VERSION, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
});
const createdOk = (name = 'Anna') => ({ ok: true, created: true, notify_email: 'recepcja@gabinet.pl', clinic: { name: 'Perfect Smile' }, location: LOC, request: { ...REQUEST, name, appointment: null } });

let calls; let rpc; let mails;
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = []; mails = []; rpc = {};
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('turnstile')) return Response.json({ success: true });
    const name = String(url).split('/rpc/')[1];
    return new Response(JSON.stringify(rpc[name] ?? {}), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const mailer = { channel: 'test', async send(m) { mails.push(m); } };
const post = (path, body, { headers = {}, origin = ORIGIN } = {}) => new Request(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(origin && { origin }), ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const api = async (req, env = ENV) => {
  const res = await handleApi({ request: req, env }, { brand: {}, mailer });
  return { status: res.status, body: await res.json() };
};
const rpcArgs = (name) => JSON.parse(calls.find((c) => c.url.endsWith(`/rpc/${name}`)).init.body);
const noCalls = () => assert.equal(calls.length, 0, 'bez żadnych wywołań sieciowych');

// ——— telefon ———

test('telefon: spacje, myślniki, nawiasy, +48 / 0048 / 48 / bez kierunkowego, znaki niewidzialne', () => {
  for (const raw of ['600100200', '600 100 200', '600-100-200', '+48 600 100 200', '0048 600 100 200', '48600100200', '(+48) 600.100.200', '‭+48 600 100 200‬', '  600 100 200  ']) {
    assert.equal(normalizePhone(raw), '+48600100200', JSON.stringify(raw));
  }
  for (const bad of ['', '   ', 'abc', '600 100 20', '600100200; DROP', '<script>', null, undefined, 600100200, {}, []]) {
    assert.equal(normalizePhone(bad), null, JSON.stringify(bad));
    assert.equal(parseRequest({ ...valid(), phone: bad }), null, `parseRequest ${JSON.stringify(bad)}`);
  }
});

// ——— imię ———

test('imię: 80 znaków tak, 81 nie; emoji tak; nowa linia → jedna linia; same zero-width → odrzucone', () => {
  assert.ok(parseRequest({ ...valid(), name: 'x'.repeat(80) }));
  assert.equal(parseRequest({ ...valid(), name: 'x'.repeat(81) }), null);
  assert.equal(parseRequest({ ...valid(), name: 'Ola 🍕' }).name, 'Ola 🍕');
  assert.equal(parseRequest({ ...valid(), name: 'Jan\r\nBcc: ktos@evil.pl' }).name, 'Jan Bcc: ktos@evil.pl');
  assert.equal(cleanName('Jan\u0000Kowalski'), 'JanKowalski');
  assert.equal(parseRequest({ ...valid(), name: '​ ​' }), null);
  assert.equal(parseRequest({ ...valid(), name: '   ' }), null);
  for (const bad of [null, 42, [], {}, undefined]) assert.equal(parseRequest({ ...valid(), name: bad }), null);
});

test('imię z HTML: do RPC dosłownie, w M2 i M3 zamienione na tekst', async () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  rpc.create_request = createdOk(evil);
  const { status } = await api(post('/api/request', { ...valid(), name: evil }));
  assert.equal(status, 200);
  assert.equal(rpcArgs('create_request').p_name, evil);
  const toPatient = mails.find((m) => m.to === 'anna@poczta.pl');
  // M2 w ogóle nie zawiera imienia (adres niezweryfikowany), więc nie ma czego escapować
  assert.ok(toPatient && !toPatient.html.includes('<script>') && !toPatient.html.includes('<img'));
  assert.ok(!toPatient.html.includes('script') && !toPatient.text.includes('script'));

  const m2 = requestPatientEmail({ request: { ...REQUEST, name: evil }, clinic: { name: 'G' }, location: LOC });
  assert.ok(!m2.html.includes('<script>') && !m2.html.includes('<img'));
  const m3 = appointmentEmail({ kind: 'confirmed', request: { ...REQUEST, name: evil }, clinic: { name: 'G' } });
  assert.ok(!m3.html.includes('<script>') && !m3.html.includes('<img') && m3.html.includes('&lt;script&gt;'));
});

// ——— e-mail ———

test('e-mail: wielkie litery i spacje normalizowane; nagłówki, dwa adresy, spacja w środku → 400; "" i null → bez e-maila', () => {
  assert.equal(parseRequest({ ...valid(), email: '  ANNA@Poczta.PL  ' }).email, 'anna@poczta.pl');
  for (const bad of ['an na@poczta.pl', 'a@x.pl, b@y.pl', 'a@x.pl b@y.pl', 'a@x.pl\nBcc: b@y.pl', '\nBcc: b@y.pl', '<a@x.pl>', 'a@x', '@x.pl', 5, [], {}, false]) {
    assert.equal(parseRequest({ ...valid(), email: bad }), null, JSON.stringify(bad));
    assert.equal(normalizeEmail(bad), null);
  }
  for (const empty of ['', null, undefined]) assert.equal(parseRequest({ ...valid(), email: empty }).email, null);
});

test('zgoda bez e-maila → 400 bez wywołań; zgoda z e-mailem OK', async () => {
  for (const flags of [{ recallConsent: true }, { reviewConsent: true }, { recallConsent: true, reviewConsent: true }]) {
    for (const email of ['', null, undefined]) {
      calls = [];
      assert.equal((await api(post('/api/request', { ...valid(), ...flags, email }))).status, 400);
      noCalls();
    }
    assert.ok(parseRequest({ ...valid(), ...flags }));
  }
});

// ——— pola wyboru ———

test('kind: obce wartości → 400', () => {
  for (const kind of ['implanty', 'PRZEGLAD', ' przeglad', '', null, undefined, [], ['przeglad'], {}, '__proto__', 'toString', 'constructor', 5]) {
    assert.equal(parseRequest({ ...valid(), kind }), null, JSON.stringify(kind));
  }
  for (const kind of ['przeglad', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'dziecko']) assert.ok(parseRequest({ ...valid(), kind }));
});

test('location: wielkie litery, ../, 21 znaków, liczba → 400', () => {
  for (const location of ['LOK-1', '../lok-1', 'lok 1', 'x'.repeat(21), '', 5, null, undefined, ['lok-1'], 'lok-1\n']) {
    assert.equal(parseRequest({ ...valid(), location }), null, JSON.stringify(location));
  }
  assert.ok(parseRequest({ ...valid(), location: 'x'.repeat(20) }));
});

test('days: poza zakresem, duplikaty, ułamki, teksty, za dużo → 400; [] i brak OK', () => {
  for (const days of [[0], [7], [1, 1], [1.5], ['1'], [1, 2, 3, 4, 5, 6, 1], 'pon', 5, {}, [null], [-1], [NaN]]) {
    assert.equal(parseRequest({ ...valid(), days }), null, JSON.stringify(days));
  }
  assert.deepEqual(parseRequest({ ...valid(), days: [] }).days, []);
  assert.deepEqual(parseRequest({ ...valid(), days: undefined }).days, []);
  assert.deepEqual(parseRequest({ ...valid(), days: [1, 2, 3, 4, 5, 6] }).days, [1, 2, 3, 4, 5, 6]);
});

test('timeOfDay: obce wartości → 400, brak = dowolna', () => {
  for (const timeOfDay of ['wieczor', 'RANO', '', 5, [], '__proto__']) assert.equal(parseRequest({ ...valid(), timeOfDay }), null, JSON.stringify(timeOfDay));
  assert.equal(parseRequest({ ...valid(), timeOfDay: undefined }).timeOfDay, 'dowolna');
});

test('zgody: tylko boolean ("true", 1, "yes" → 400)', () => {
  for (const v of ['true', 1, 'yes', 0, 'false', [], {}, null]) {
    assert.equal(parseRequest({ ...valid(), recallConsent: v }), null, `recall ${JSON.stringify(v)}`);
    assert.equal(parseRequest({ ...valid(), reviewConsent: v }), null, `review ${JSON.stringify(v)}`);
  }
  const p = parseRequest({ ...valid(), recallConsent: undefined, reviewConsent: undefined });
  assert.deepEqual([p.recallConsent, p.reviewConsent], [false, false]);
});

test('turnstileToken: za krótki, za długi, nie tekst → 400', () => {
  for (const t of ['', 'x'.repeat(9), 'x'.repeat(2049), null, 5, undefined, []]) assert.equal(parseRequest({ ...valid(), turnstileToken: t }), null);
  assert.ok(parseRequest({ ...valid(), turnstileToken: 'x'.repeat(2048) }));
});

test('dodatkowe pola (slug, clinic_id, status, notatka) są ignorowane: RPC dostaje dokładnie ustalony zbiór kluczy', async () => {
  rpc.create_request = createdOk();
  await api(post('/api/request', { ...valid(), slug: 'inna', clinic_id: 'x', status: 'odbyta', notatka: 'boli ząb', p_slug: 'inna' }));
  const args = rpcArgs('create_request');
  assert.deepEqual(Object.keys(args).sort(), [
    'p_consent_version', 'p_days', 'p_email', 'p_kind', 'p_location', 'p_name', 'p_phone', 'p_recall_consent', 'p_request_id',
    'p_review_consent', 'p_slug', 'p_time_of_day', 'p_ip_hash',
  ].sort());
  assert.equal(args.p_slug, 'perfect-smile');
  assert.equal(args.p_consent_version, '2026-11-v1');
  assert.ok(!JSON.stringify(args).includes('boli'));
  assert.ok(!mails.some((m) => (m.text + m.html).includes('boli')));
});

// ——— ciało i nagłówki ———

test('ciało: puste, tablica, null, liczba, tekst, urwany JSON → 400 bez wywołań', async () => {
  for (const raw of ['', '[]', 'null', '42', '"tekst"', '{', '{"phone":', '\u0000']) {
    calls = [];
    for (const path of ['/api/request', '/api/confirm', '/api/unsubscribe']) {
      assert.equal((await api(post(path, raw))).status, 400, `${path} ${JSON.stringify(raw)}`);
    }
    noCalls();
  }
});

test('10 MB → 413 bez wywołań; /api/confirm i /api/unsubscribe mają limit 512 B', async () => {
  assert.equal((await api(post('/api/request', { ...valid(), name: 'x'.repeat(10 * 1024 * 1024) }))).status, 413);
  assert.equal((await api(post('/api/request', { ...valid(), name: 'ł'.repeat(2500) }))).status, 413, 'ponad 4096 B');
  assert.equal((await api(post('/api/confirm', { token: TOKEN, x: 'x'.repeat(600) }))).status, 413);
  assert.equal((await api(post('/api/unsubscribe', { token: TOKEN, x: 'x'.repeat(600) }))).status, 413);
  noCalls();
});

test('brak lub obcy origin → 403, zły content-type → 415; bez wywołań', async () => {
  for (const path of ['/api/request', '/api/confirm', '/api/unsubscribe']) {
    assert.equal((await api(post(path, valid(), { origin: null }))).status, 403, path);
    assert.equal((await api(post(path, valid(), { origin: 'https://evil.example' }))).status, 403, path);
    assert.equal((await api(post(path, valid(), { origin: 'https://perfect-smile.pl.evil.example' }))).status, 403, path);
    assert.equal((await api(post(path, valid(), { headers: { 'content-type': 'text/plain' } }))).status, 415, path);
  }
  noCalls();
});

// ——— podwójne wysłanie i awarie ———

test('to samo żądanie dwa razy: jeden komplet maili, ten sam requestId do bazy', async () => {
  rpc.create_request = createdOk();
  assert.equal((await api(post('/api/request', valid()))).body.email, 'queued');
  assert.equal(mails.length, 2);
  rpc.create_request = { ok: true, created: false };
  const second = await api(post('/api/request', valid()));
  assert.deepEqual(second.body, { ok: true, replay: true });
  assert.equal(mails.length, 2, 'drugi komplet nie wychodzi');
  assert.equal(rpcArgs('create_request').p_request_id, valid().requestId);
});

test('baza odpowiada 504 → 502, bez maili', async () => {
  globalThis.fetch = async (url) => (String(url).includes('turnstile') ? Response.json({ success: true }) : new Response('upstream timeout', { status: 504 }));
  const o = console.error; console.error = () => {};
  try {
    const r = await api(post('/api/request', valid()));
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'server');
  } finally { console.error = o; }
  assert.equal(mails.length, 0);
});

// ——— tokeny ———

test('token: wielkie litery, 63 znaki, spacja, null, liczba, tablica → 400 bez wywołań (confirm, unsubscribe)', async () => {
  for (const token of [TOKEN.toUpperCase(), TOKEN.slice(1), `${TOKEN} `, ` ${TOKEN}`, `${TOKEN}\n`, '', null, 5, [TOKEN], undefined, 'g'.repeat(64)]) {
    for (const path of ['/api/confirm', '/api/unsubscribe']) {
      assert.equal((await api(post(path, { token }))).status, 400, `${path} ${JSON.stringify(token)}`);
    }
  }
  noCalls();
});

// ——— cron ———

test('cron: "bearer" małą literą, sekret ze spacją, sam sekret, pusty nagłówek → 401', async () => {
  const S = ENV.CRON_SECRET;
  for (const authorization of [`bearer ${S}`, `Bearer ${S} x`, `Bearer  ${S}`, S, '', 'Bearer ', `Basic ${S}`, `Bearer ${S}x`]) {
    const req = new Request(`${ORIGIN}/api/cron`, { method: 'POST', headers: { authorization } });
    assert.equal((await api(req)).status, 401, JSON.stringify(authorization));
  }
  noCalls();
});
