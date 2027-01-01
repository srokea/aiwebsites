// Testy „złośliwego / nieostrożnego użytkownika”: dziwne dane we wszystkich formularzach przez /api/*.
// Bez sieci: fetch do Turnstile i Supabase oraz wysyłka maili są podmienione. Reguły terminu (wczoraj, za rok,
// godziny otwarcia, liczba osób względem stolików) sprawdza baza — tu sprawdzamy, że API je poprawnie przekazuje i mapuje;
// same reguły w SQL pilnuje supabase/tests/booking_test.sql.
// Uruchom: node --test rsaas/tests/malicious.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../server/api.js';
import { parseInput } from '../server/reserve-handler.js';
import { parseInquiry, parseChange } from '../server/api.js';
import { cleanName, optionalText } from '../server/http.js';
import { confirmationEmail, inquiryRestaurantEmail } from '../server/confirmation-email.js';
import { normalizePhone } from '../client/phone.js';
import { normalizeEmail } from '../client/email.js';

const ORIGIN = 'https://alticcio.pl';
const ENV = {
  RESTAURANT_SLUG: 'alticcio',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret', // sekret-ok
  CRON_SECRET: 'c'.repeat(40),
};
const TOKEN = 'ab'.repeat(32);
const RESTAURANT = { name: 'Alticcio', address: 'Hala Targowa, Gdańsk', phone: '531 122 360' };
const RES = { id: '11111111-2222-4333-8444-555555555555', starts_at: '2026-12-04T18:30:00+00:00', ends_at: '2026-12-04T20:30:00+00:00', date: '2026-12-04', time: '19:30', end_time: '21:30', duration_min: 120, party_size: 2, guest_name: 'Anna', lang: 'pl', revision: 0 };

const valid = () => ({
  requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', date: '2026-12-04', time: '19:30', party: 2, duration: 120,
  name: 'Anna', phone: '600 100 200', email: 'anna@example.com', comment: null, acceptedRules: true, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', // sekret-ok
});
const validInquiry = () => ({
  requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', kind: 'group', date: '2026-12-20', time: '19:00', party: 30,
  name: 'Firma', phone: '600 100 200', email: 'firma@example.com', message: 'wigilia', lang: 'pl', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', // sekret-ok
});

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
const post = (path, body) => new Request(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: ORIGIN },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const api = async (req) => {
  const res = await handleApi({ request: req, env: ENV }, { brand: {}, mailer });
  return { status: res.status, body: await res.json() };
};
const rpcArgs = (name) => JSON.parse(calls.find((c) => c.url.endsWith(`/rpc/${name}`)).init.body);
const created = (name = 'Anna') => ({
  ok: true, created: true, cancel_token: TOKEN, cancel_min_before: 120, restaurant: RESTAURANT, cancellable: true,
  reservation: { ...RES, guest_name: name },
});

// ——— telefon ———

test('telefon: spacje, myślniki, nawiasy, +48 / 0048 / 48 / bez kierunkowego, znaki niewidzialne z kopiowania', () => {
  for (const raw of [
    '600100200', '600 100 200', '600-100-200', '+48 600 100 200', '+48-600-100-200', '0048 600 100 200', '48600100200',
    '(+48) 600.100.200', '+48 600–100–200', '‭+48 600 100 200‬', ' 600 100 200', '  600 100 200  ',
  ]) {
    assert.equal(normalizePhone(raw), '+48600100200', JSON.stringify(raw));
  }
  assert.equal(normalizePhone('+49 30 12345678'), '+493012345678');
  for (const bad of ['', '   ', 'abc', '600 100 20', '600 100 200 300 400 500', '+48 600 100 20x', '600100200; DROP', '<script>', null, undefined, 600100200, {}, []]) {
    assert.equal(normalizePhone(bad), null, JSON.stringify(bad));
  }
});

// ——— imię ———

test('imię: polskie znaki, nazwisko dwuczłonowe i emoji przechodzą bez zmian', () => {
  assert.equal(cleanName('Łukasz Kowalski-Żółć'), 'Łukasz Kowalski-Żółć');
  assert.equal(cleanName('Zażółć Gęślą Jaźń'), 'Zażółć Gęślą Jaźń');
  assert.equal(cleanName('Ola 🍕'), 'Ola 🍕');
  assert.equal(parseInput({ ...valid(), name: 'Łukasz Kowalski-Żółć' }).name, 'Łukasz Kowalski-Żółć');
});

test('imię: znaki sterujące, niewidzialne i podział linii → jedna czysta linia; zero-width samo to „puste”', () => {
  assert.equal(cleanName('Jan\r\nBcc: ktos@evil.pl'), 'Jan Bcc: ktos@evil.pl');
  assert.equal(cleanName('Jan\u0000Kowalski'), 'JanKowalski');
  assert.equal(cleanName('  Anna \t  Maria  '), 'Anna Maria');
  assert.equal(cleanName('​‍﻿'), '');
  assert.equal(parseInput({ ...valid(), name: '​ ​' }), null);
  assert.equal(cleanName('Ala\ud800'), 'Ala�', 'osierocony surrogate nie ma wywalić zapisu w bazie');
  assert.equal(cleanName(null), '');
  assert.equal(cleanName(42), '');
});

test('imię: 80 znaków tak, 81 nie (rezerwacja i zapytanie)', () => {
  assert.ok(parseInput({ ...valid(), name: 'x'.repeat(80) }));
  assert.equal(parseInput({ ...valid(), name: 'x'.repeat(81) }), null);
  assert.ok(parseInquiry({ ...validInquiry(), name: 'x'.repeat(80) }));
  assert.equal(parseInquiry({ ...validInquiry(), name: 'x'.repeat(81) }), null);
  assert.equal(parseInquiry({ ...validInquiry(), name: '  \n ' }), null);
});

test('imię i wiadomość z HTML: trafiają do bazy jako zwykły tekst, a w mailu są zamienione na tekst', async () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  rpc.create_reservation = created(evil);
  const { status } = await api(post('/api/reserve', { ...valid(), name: evil, comment: `"><svg onload=alert(3)>` }));
  assert.equal(status, 200);
  const args = rpcArgs('create_reservation');
  assert.equal(args.p_name, evil, 'nic nie jest „naprawiane” po cichu — zapisujemy tekst, nie wykonujemy go');
  assert.equal(mails.length, 1);
  assert.ok(!mails[0].html.includes('<script>') && !mails[0].html.includes('<img'), 'mail do gościa');

  const mail = confirmationEmail({ reservation: { ...RES, guest_name: evil }, restaurant: RESTAURANT, cancelUrl: `${ORIGIN}/odwolaj/#${TOKEN}`, cancelMinBefore: 120 });
  assert.ok(!mail.html.includes('<script>') && !mail.html.includes('<img'));
  assert.ok(mail.html.includes('&lt;script&gt;'));

  const iq = inquiryRestaurantEmail({
    inquiry: { id: 'i', kind: 'group', date: '2026-12-20', time: null, party_size: 30, guest_name: evil, guest_phone: '+48600100200', guest_email: 'a@b.pl', message: evil, lang: 'pl' },
    restaurant: RESTAURANT,
  });
  assert.ok(!iq.html.includes('<script>') && !iq.html.includes('<img'), 'mail do restauracji');
});

// ——— e-mail ———

test('e-mail: wielkie litery i spacje na brzegach OK; spacje w środku, przecinek, dwa adresy, nagłówki → odrzucone', () => {
  assert.equal(normalizeEmail('  ANNA@Example.COM  '), 'anna@example.com');
  assert.equal(normalizeEmail(' anna@example.com '), 'anna@example.com');
  for (const bad of ['an na@example.com', 'a@x.pl, b@y.pl', 'a@x.pl b@y.pl', 'a@x.pl\nBcc: b@y.pl', '<a@x.pl>', '"a b"@x.pl', 'a@x', '@x.pl', 'a@@x.pl']) {
    assert.equal(normalizeEmail(bad), null, JSON.stringify(bad));
  }
});

// ——— liczba osób, czas trwania, daty ———

test('liczba osób: 0, ujemna, 999, ułamek, tekst, null, NaN → 400 i żadnych wywołań (rezerwacja, zmiana, zapytanie)', async () => {
  for (const party of [0, -1, -999, 51, 999, 2.5, '2', null, NaN, Infinity, [2], {}]) {
    calls = [];
    assert.equal((await api(post('/api/reserve', { ...valid(), party }))).status, 400, `reserve ${String(party)}`);
    assert.equal((await api(post('/api/change', { token: TOKEN, date: '2026-12-04', time: '19:30', party, duration: 120 }))).status, 400, `change ${String(party)}`);
    assert.equal(calls.length, 0, `bez sieci dla ${String(party)}`);
  }
  for (const party of [0, -5, 501, 12.5, '30', null]) {
    assert.equal(parseInquiry({ ...validInquiry(), party }), null, `inquiry ${String(party)}`);
  }
  assert.ok(parseInput({ ...valid(), party: 50 }));
  assert.ok(parseInquiry({ ...validInquiry(), party: 500 }));
});

test('czas trwania: ujemny, 0, ułamek, ogromny → odrzucony przed bazą', () => {
  for (const duration of [0, -120, 29, 481, 1e9, 90.5, '120', null]) {
    assert.equal(parseInput({ ...valid(), duration }), null, String(duration));
    assert.equal(parseChange({ token: TOKEN, date: '2026-12-04', time: '19:30', party: 2, duration }), null, String(duration));
  }
});

test('data i godzina: śmieci w formacie odrzucone, a wczoraj / za rok / po godzinach zwraca baza jako „niedostępne”', async () => {
  for (const date of ['25.09.2026', '2026-9-25', '2026-12-04T19:30', '', null, 20261204, '0000-00-00 ', '2026-12-04; drop']) {
    assert.equal(parseInput({ ...valid(), date }), null, JSON.stringify(date));
  }
  for (const time of ['7:00', '25:00', '19:60', '19:30:00', '', null, 1930, '19.30']) {
    assert.equal(parseInput({ ...valid(), time }), null, JSON.stringify(time));
  }
  // Rzeczywistą zasadę (wczoraj, dziś po godzinach, za rok) stosuje baza; tu: każdy jej kod kończy się czytelną odpowiedzią.
  for (const [err, status, code] of [['too_soon', 409, 'unavailable'], ['beyond_horizon', 409, 'unavailable'], ['outside_hours', 409, 'unavailable'],
    ['closed', 409, 'unavailable'], ['invalid_party', 422, 'invalid'], ['invalid_duration', 422, 'invalid']]) {
    rpc.create_reservation = { ok: false, error: err };
    const r = await api(post('/api/reserve', { ...valid(), date: '2020-01-01' }));
    assert.equal(r.status, status, err);
    assert.equal(r.body.error, code, err);
  }
  assert.equal(mails.length, 0);
});

// ——— długie teksty i rozmiar żądania ———

test('komentarz: 500 znaków OK, 501 nie; wiadomość w zapytaniu 1000 vs 1001', () => {
  assert.ok(parseInput({ ...valid(), comment: 'ą'.repeat(500) }));
  assert.equal(parseInput({ ...valid(), comment: 'ą'.repeat(501) }), null);
  assert.ok(parseInquiry({ ...validInquiry(), message: 'ł'.repeat(1000) }));
  assert.equal(parseInquiry({ ...validInquiry(), message: 'ł'.repeat(1001) }), null);
  assert.equal(optionalText('a\u0000b', 10).value, 'ab');
  assert.equal(optionalText('   ', 10).value, null);
});

test('zapytanie: długa wiadomość po polsku z tokenem Turnstile mieści się w limicie, 10 MB nie', async () => {
  rpc.create_inquiry = { ok: true, created: false };
  const long = { ...validInquiry(), message: 'ł'.repeat(1000), turnstileToken: 'T'.repeat(2000) };
  assert.equal((await api(post('/api/inquiry', long))).status, 200);
  calls = [];
  assert.equal((await api(post('/api/inquiry', { ...validInquiry(), message: 'x'.repeat(10 * 1024 * 1024) }))).status, 413);
  assert.equal((await api(post('/api/reserve', { ...valid(), comment: 'x'.repeat(10 * 1024 * 1024) }))).status, 413);
  assert.equal(calls.length, 0, 'ogromne żądanie nie dochodzi do Turnstile ani bazy');
});

test('żądanie: puste ciało, tablica, null, liczba i śmieci → 400 bez wywołań', async () => {
  for (const raw of ['', '[]', 'null', '42', '"tekst"', '{', '{"party":', '\u0000']) {
    calls = [];
    for (const path of ['/api/reserve', '/api/inquiry', '/api/change', '/api/confirm-mail']) {
      assert.equal((await api(post(path, raw))).status, 400, `${path} ${JSON.stringify(raw)}`);
    }
    assert.equal(calls.length, 0);
  }
});

// ——— podwójne wysłanie, dwie karty, ten sam link ———

test('to samo żądanie wysłane dwa razy (drugie kliknięcie, dwie karty): jedna rezerwacja, jeden mail', async () => {
  rpc.create_reservation = created();
  const first = await api(post('/api/reserve', valid()));
  assert.equal(first.body.email, 'sent');
  rpc.create_reservation = { ok: true, created: false, restaurant: RESTAURANT, reservation: RES };
  const second = await api(post('/api/reserve', valid()));
  assert.equal(second.status, 200);
  assert.equal(second.body.email, 'skipped');
  assert.equal(mails.length, 1, 'drugi mail nie wychodzi');
  assert.equal(rpcArgs('create_reservation').p_request_id, valid().requestId, 'ten sam identyfikator próby idzie do bazy');
});

test('dwie karty o ten sam stolik: przegrywająca dostaje „zajęte”, nie błąd serwera', async () => {
  rpc.create_reservation = { ok: false, error: 'slot_taken' };
  const r = await api(post('/api/reserve', valid()));
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'slot_taken');
});

test('link z maila: odwołana rezerwacja i ten sam link drugi raz → czytelny kod, bez maila', async () => {
  for (const [err, status] of [['too_late', 409], ['not_found', 404], ['unchanged', 409]]) {
    rpc.change_reservation_by_token = { ok: false, error: err };
    const r = await api(post('/api/change', { token: TOKEN, date: '2026-12-04', time: '19:30', party: 2, duration: 120 }));
    assert.equal(r.status, status, err);
    assert.equal(r.body.error, err);
  }
  assert.equal(mails.length, 0);
  // token w złym kształcie (np. ktoś skrócił link, wielkie litery z poczty) nie dociera do bazy
  calls = [];
  for (const token of [TOKEN.toUpperCase(), TOKEN.slice(1), `${TOKEN} `, '', null, 5]) {
    assert.equal((await api(post('/api/change', { token, date: '2026-12-04', time: '19:30', party: 2, duration: 120 }))).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('baza wolna albo zawieszona: żądanie kończy się błędem 502, nie wisi i nie zapisuje', async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes('turnstile')) return Response.json({ success: true });
    return new Response('upstream timeout', { status: 504 });
  };
  const o = console.error; console.error = () => {};
  try {
    const r = await api(post('/api/reserve', valid()));
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'server');
  } finally { console.error = o; }
  assert.equal(mails.length, 0);
});
