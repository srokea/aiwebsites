// Testy /api/change, /api/inquiry, /api/confirm-mail, /api/cron, routera, .ics, wysyłki (Resend) i tłumaczeń.
// Bez sieci: fetch do Turnstile, Supabase i Resend jest podmieniony, maile trafiają do atrapy.
// Uruchom: node --test rsaas/tests/api.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../server/api.js';
import { buildIcs, foldLine, icsText } from '../server/ics.js';
import { createMailer } from '../server/mailer.js';
import { buildMessage } from '../server/smtp.js';
import { confirmationEmail, changeUrlFrom, digestEmail, inquiryRestaurantEmail, inquiryGuestEmail } from '../server/confirmation-email.js';
import { missingKeys, t } from '../client/i18n.js';
import { formatPeople, formatDuration, formatLongDate } from '../client/format.js';

const ORIGIN = 'https://alticcio.pl';
const ENV = {
  RESTAURANT_SLUG: 'alticcio',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret', // sekret-ok
  CRON_SECRET: 'c'.repeat(40),
};
const TOKEN = 'ab'.repeat(32);
const RESTAURANT = { name: 'Alticcio', address: 'Hala Targowa, Plac Dominikański 1, 80-844 Gdańsk', phone: '531 122 360' };
const RES = {
  id: '11111111-2222-4333-8444-555555555555', date: '2026-12-04', time: '19:30', end_time: '21:30',
  starts_at: '2026-12-04T18:30:00+00:00', ends_at: '2026-12-04T20:30:00+00:00', duration_min: 120,
  party_size: 2, guest_name: 'Hans', lang: 'de', revision: 1,
};

let calls; let rpc; let mails; let mailFail;
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = []; mails = []; mailFail = () => false;
  rpc = {};
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('turnstile')) return Response.json({ success: true });
    const name = String(url).split('/rpc/')[1];
    const body = typeof rpc[name] === 'function' ? rpc[name](JSON.parse(init.body)) : rpc[name];
    return new Response(JSON.stringify(body ?? {}), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const mailer = {
  channel: 'test',
  async send(m) {
    mails.push(m);
    if (mailFail(m)) throw new Error('SMTP 550');
  },
};

function post(path, body, { origin = ORIGIN, headers = {} } = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin && { origin }), ...headers },
    body: JSON.stringify(body),
  });
}
const api = async (req, env = ENV) => {
  const res = await handleApi({ request: req, env }, { brand: { accent: '#C41E1E' }, mailer });
  return { status: res.status, body: await res.json() };
};
const quiet = async (fn) => { const o = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = o; } };

// ——— router ———

test('router: nieznana ścieżka → 404, GET → 405', async () => {
  assert.equal((await api(new Request(`${ORIGIN}/api/nic`, { method: 'POST' }))).status, 404);
  assert.equal((await api(new Request(`${ORIGIN}/api/change`))).status, 405);
  assert.equal((await api(new Request(`${ORIGIN}/api/__proto__`, { method: 'POST' }))).status, 404);
});

// ——— zmiana terminu ———

const change = () => ({ token: TOKEN, date: '2026-12-04', time: '19:30', party: 2, duration: 120 });

test('zmiana: RPC z tokenem, mail „nowy termin” w języku gościa z .ics, ten sam link', async () => {
  rpc.change_reservation_by_token = { ok: true, reservation: RES, restaurant: RESTAURANT, to: 'hans@example.de', lang: 'de', cancel_min_before: 120, cancellable: true };
  const { status, body } = await api(post('/api/change', change()));
  assert.equal(status, 200);
  assert.equal(body.email, 'sent');
  assert.deepEqual(JSON.parse(calls[0].init.body), { p_token: TOKEN, p_date: '2026-12-04', p_time: '19:30', p_party: 2, p_duration: 120, p_slug: 'alticcio' });
  assert.equal(calls[0].init.headers.apikey, 'sb_secret_test');
  const m = mails[0];
  assert.equal(m.to, 'hans@example.de');
  assert.match(m.subject, /^Neuer Termin im Alticcio/);
  assert.ok(m.text.includes(`${ORIGIN}/odwolaj/#${TOKEN}`), 'link z tym samym tokenem');
  assert.equal(m.attachments.length, 1);
  assert.match(m.attachments[0].content, /SEQUENCE:1\r\n/);
  assert.match(m.attachments[0].content, /UID:11111111-2222-4333-8444-555555555555@alticcio\.pl/);
});

test('zmiana: błędy z bazy i złe dane', async () => {
  for (const [err, status, code] of [['not_found', 404, 'not_found'], ['too_late', 409, 'too_late'], ['unchanged', 409, 'unchanged'],
    ['slot_taken', 409, 'slot_taken'], ['blocked', 409, 'unavailable'], ['invalid_party', 422, 'invalid']]) {
    rpc.change_reservation_by_token = { ok: false, error: err };
    const r = await api(post('/api/change', change()));
    assert.equal(r.status, status, err);
    assert.equal(r.body.error, code, err);
  }
  assert.equal(mails.length, 0);
  calls = [];
  assert.equal((await api(post('/api/change', { ...change(), token: 'x' }))).status, 400);
  assert.equal((await api(post('/api/change', change(), { origin: 'https://evil.example' }))).status, 403);
  assert.equal(calls.length, 0);
});

// ——— zapytanie o grupę ———

const inquiry = () => ({
  requestId: '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b', kind: 'group', date: '2026-12-20', time: '19:00', party: 30,
  name: 'Firma', phone: '600 100 200', email: 'Firma@Example.com', message: 'wigilia firmowa', lang: 'en', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', // sekret-ok
});
const inquiryOk = () => ({
  ok: true, created: true, notify_email: 'szef@alticcio.pl', restaurant: RESTAURANT,
  inquiry: { id: 'i1', kind: 'group', date: '2026-12-20', time: '19:00', party_size: 30, guest_name: 'Firma', guest_phone: '+48600100200', guest_email: 'firma@example.com', message: 'wigilia firmowa', lang: 'en' },
});

test('zapytanie: Turnstile, RPC ze slugiem z env, mail do restauracji (Reply-To gość) i do gościa po angielsku', async () => {
  rpc.create_inquiry = inquiryOk();
  const { status, body } = await api(post('/api/inquiry', { ...inquiry(), slug: 'inna' }));
  assert.equal(status, 200);
  assert.equal(body.email, 'sent');
  const args = JSON.parse(calls[1].init.body);
  assert.equal(args.p_slug, 'alticcio');
  assert.equal(args.p_phone, '+48600100200');
  assert.equal(args.p_email, 'firma@example.com');
  assert.equal(mails.length, 2);
  assert.equal(mails[0].to, 'szef@alticcio.pl');
  assert.equal(mails[0].replyTo, 'firma@example.com');
  assert.match(mails[0].subject, /^Zapytanie: większa grupa, 30 osób/);
  assert.ok(mails[0].text.includes('Język gościa: angielski'));
  assert.equal(mails[1].to, 'firma@example.com');
  assert.equal(mails[1].subject, 'Your enquiry: Alticcio');
});

test('zapytanie: błędy', async () => {
  for (const [err, status] of [['limit', 429], ['disabled', 409], ['too_small', 422], ['invalid', 422]]) {
    rpc.create_inquiry = { ok: false, error: err };
    assert.equal((await api(post('/api/inquiry', inquiry()))).status, status, err);
  }
  calls = [];
  assert.equal((await api(post('/api/inquiry', { ...inquiry(), kind: 'wesele' }))).status, 400);
  assert.equal((await api(post('/api/inquiry', { ...inquiry(), party: 0 }))).status, 400);
  assert.equal(calls.length, 0, 'złe dane: bez Turnstile i bazy');
});

test('zapytanie: mail do restauracji nie wyszedł → email: failed, zapytanie i tak zapisane', async () => {
  rpc.create_inquiry = inquiryOk();
  mailFail = (m) => m.to === 'szef@alticcio.pl';
  const { status, body } = await quiet(() => api(post('/api/inquiry', inquiry())));
  assert.equal(status, 200);
  assert.equal(body.email, 'failed');
});

// ——— potwierdzenie z panelu ———

test('confirm-mail: token → mail z potwierdzeniem; drugi raz → 409', async () => {
  rpc.claim_confirmation_mail = { ok: true, reservation: { ...RES, lang: 'en' }, restaurant: RESTAURANT, to: 'mail@example.com', lang: 'en', cancel_min_before: 120, cancellable: true };
  const r = await api(post('/api/confirm-mail', { token: TOKEN }));
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[0].init.body).p_slug, 'alticcio');
  assert.match(mails[0].subject, /^Your table at Alticcio/);
  rpc.claim_confirmation_mail = { ok: false, error: 'already_sent' };
  assert.equal((await api(post('/api/confirm-mail', { token: TOKEN }))).status, 409);
  assert.equal((await api(post('/api/confirm-mail', { token: 'zly' }))).status, 400);
});

test('staff-mail: zmiana i odwołanie przez restaurację; nieudana wysyłka oddaje znacznik', async () => {
  const claim = (kind, lang) => ({ ok: true, kind, reservation: { ...RES, lang }, restaurant: RESTAURANT, to: 'mail@example.com', lang, cancel_min_before: 120, cancellable: true });
  rpc.claim_notice_mail = claim('changed', 'pl');
  assert.deepEqual((await api(post('/api/staff-mail', { token: TOKEN }))).body, { ok: true, email: 'sent' });
  assert.ok(mails[0].text.includes(`/odwolaj/#${TOKEN}`) && mails[0].attachments.length === 1);

  for (const lang of ['pl', 'en', 'de', 'uk']) {
    mails = [];
    rpc.claim_notice_mail = claim('cancelled', lang);
    await api(post('/api/staff-mail', { token: TOKEN }));
    assert.equal(mails[0].attachments.length, 0, 'odwołana rezerwacja bez .ics');
    assert.ok(!mails[0].text.includes('/odwolaj/') && !mails[0].html.includes('/odwolaj/'), 'nie ma czego odwoływać');
    assert.ok(mails[0].text.includes(`${ORIGIN}/#rezerwacja`));
  }

  mailFail = () => true;
  assert.equal((await quiet(() => api(post('/api/staff-mail', { token: TOKEN })))).body.email, 'failed');
  assert.ok(calls.some((c) => c.url.endsWith('/release_notice_mail')));
  rpc.claim_notice_mail = { ok: false, error: 'not_found' };
  assert.notEqual((await api(post('/api/staff-mail', { token: TOKEN }))).status, 200);
  assert.equal((await api(post('/api/staff-mail', { token: 'zly' }))).status, 400);
  assert.equal((await api(post('/api/staff-mail', { token: TOKEN }, { origin: 'https://zla.pl' }))).status, 403);
});

test('przypomnienie: przycisk „będę” tylko, gdy baza na to pozwala; imię gościa nie wstrzyknie HTML', () => {
  const mail = (confirmable) => confirmationEmail({ reservation: { ...RES, guest_name: '<b>Jan</b>' }, restaurant: RESTAURANT, cancelUrl: `${ORIGIN}/odwolaj/#${TOKEN}`, cancelMinBefore: 120, lang: 'pl', kind: 'reminder', confirmable });
  assert.ok(mail(true).text.includes(`/odwolaj/?potwierdz#${TOKEN}`) && mail(true).html.includes(`/odwolaj/?potwierdz#${TOKEN}`));
  assert.ok(!mail(false).text.includes('potwierdz#') && !mail(false).html.includes('potwierdz#'));
  assert.ok(!mail(true).html.includes('<b>Jan'));
});

// ——— cron ———

const cronReq = (secret = ENV.CRON_SECRET) => new Request(`${ORIGIN}/api/cron`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } });

test('cron: zły albo brak sekretu → 401, krótki sekret w env → 500', async () => {
  assert.equal((await api(cronReq('zly'))).status, 401);
  assert.equal((await api(new Request(`${ORIGIN}/api/cron`, { method: 'POST' }))).status, 401);
  assert.equal((await quiet(() => api(cronReq('krotki'), { ...ENV, CRON_SECRET: 'krotki' }))).status, 500);
  assert.equal(calls.length, 0);
});

test('cron: przypomnienia (bez .ics, nowy token w linku), nieudane wracają do kolejki; poranny mail', async () => {
  const item = (id, to, token) => ({ reservation: { ...RES, id }, restaurant: RESTAURANT, to, lang: 'de', token, cancel_min_before: 120, cancellable: true });
  rpc.claim_reminders = { ok: true, items: [item('r1', 'a@example.com', 'cd'.repeat(32)), item('r2', 'b@example.com', 'ef'.repeat(32))] };
  rpc.claim_digest = { ok: true, due: true, to: 'szef@alticcio.pl', date: '2026-12-04', restaurant: RESTAURANT, new_inquiries: 2,
    reservations: [{ time: '19:30', end_time: '21:30', party_size: 2, table_label: '7', guest_name: 'Hans', guest_phone: '+491701234567', comment: null, source: 'online', no_shows: 1 }],
    closures: [] };
  rpc.release_reminder = null;
  mailFail = (m) => m.to === 'b@example.com';

  const { status, body } = await quiet(() => api(cronReq()));
  assert.equal(status, 200);
  assert.deepEqual(body.reminders, { sent: 1, failed: 1 });
  assert.equal(body.digest, 'sent');
  const reminder = mails.find((m) => m.to === 'a@example.com');
  assert.match(reminder.subject, /^Morgen bei uns/);
  assert.ok(reminder.text.includes(`${ORIGIN}/odwolaj/#${'cd'.repeat(32)}`));
  assert.equal(reminder.attachments.length, 0, 'przypomnienie bez .ics');
  const released = calls.filter((c) => c.url.endsWith('/release_reminder')).map((c) => JSON.parse(c.init.body));
  assert.deepEqual(released, [{ p_slug: 'alticcio', p_id: 'r2' }]);
  const digest = mails.find((m) => m.to === 'szef@alticcio.pl');
  assert.match(digest.subject, /^Dziś: 1 rezerwacja · 2 osoby/);
  assert.ok(digest.text.includes('nie przyszedł 1×') && digest.text.includes('czekające na odpowiedź: 2'));
  assert.ok(!digest.text.includes('notatka'), 'notatki o gościach nie idą mailem');
});

test('cron: poranny mail nie wyszedł → release_digest', async () => {
  rpc.claim_reminders = { ok: true, items: [] };
  rpc.claim_digest = { ok: true, due: true, to: 'szef@alticcio.pl', date: '2026-12-04', restaurant: RESTAURANT, reservations: [], closures: [], new_inquiries: 0 };
  mailFail = () => true;
  const { body } = await quiet(() => api(cronReq()));
  assert.equal(body.digest, 'failed');
  assert.ok(calls.some((c) => c.url.endsWith('/release_digest')));
});

// ——— .ics ———

test('ics: UTC, escapowanie, zawijanie linii ≤ 75 bajtów bez rozcinania UTF-8', () => {
  const ics = buildIcs({ uid: 'r1@x.pl', start: '2026-12-04T18:30:00+00:00', end: '2026-12-04T20:30:00Z', sequence: 2,
    summary: 'Stolik: Zażółć; gęślą, jaźń', location: 'Hala Targowa, ' + 'ąę'.repeat(40), stamp: new Date('2026-11-28T10:00:00Z') });
  assert.match(ics, /DTSTART:20261204T183000Z\r\n/);
  assert.match(ics, /DTEND:20261204T203000Z\r\n/);
  assert.match(ics, /SEQUENCE:2\r\n/);
  assert.ok(ics.includes('SUMMARY:Stolik: Zażółć\\; gęślą\\, jaźń'));
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `linia ≤ 75 bajtów: ${line}`);
  assert.equal(foldLine('a'.repeat(80)).split('\r\n ').join(''), 'a'.repeat(80));
  assert.equal(icsText('a\nb'), 'a\\nb');
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

// ——— wysyłka ———

test('Resend: nadawca = nazwa restauracji @ MAIL_FROM, Reply-To restauracji, załącznik base64', async () => {
  const sent = [];
  const m = createMailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'rezerwacje@agencja.pl', REPLY_TO: 'alticcio@gmail.com' }, {
    fetch: async (url, init) => { sent.push({ url, init }); return new Response('{}', { status: 200 }); },
  });
  assert.equal(m.channel, 'resend');
  await m.send({ fromName: 'Alticcio "<x>"', to: 'anna@example.com', subject: 'S', text: 'T', html: 'H', attachments: [{ filename: 'rezerwacja.ics', contentType: 'text/calendar', content: 'BEGIN:VCALENDAR' }] });
  const body = JSON.parse(sent[0].init.body);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].init.headers.authorization, 'Bearer re_test');
  assert.match(body.from, /^Alticcio\s+x <rezerwacje@agencja\.pl>$/, 'cudzysłowy i nawiasy z nazwy usunięte');
  assert.equal(body.reply_to, 'alticcio@gmail.com');
  assert.equal(Buffer.from(body.attachments[0].content, 'base64').toString(), 'BEGIN:VCALENDAR');
  await assert.rejects(m.send({ fromName: 'x', to: 'a@b.pl\r\nBcc: z@y.pl', subject: 's', text: 't', html: 'h' }));
});

test('bez kanału wysyłki → send() rzuca, channel null', async () => {
  const m = createMailer({});
  assert.equal(m.channel, null);
  await assert.rejects(m.send({ fromName: 'x', to: 'a@example.com', subject: 's', text: 't', html: 'h' }));
});

test('SMTP: Reply-To i załącznik .ics w multipart/mixed', () => {
  const msg = buildMessage({ from: { name: 'Alticcio', email: 'alticcio@gmail.com' }, to: 'anna@example.com', replyTo: 'firma@example.com',
    subject: 'S', text: 'T', html: 'H', attachments: [{ filename: 'rezerwacja.ics', contentType: 'text/calendar; charset=UTF-8; method=PUBLISH', content: 'BEGIN:VCALENDAR' }] });
  assert.match(msg, /^Reply-To: <firma@example\.com>$/m);
  assert.match(msg, /^Content-Type: multipart\/mixed; boundary="mix_/m);
  assert.match(msg, /^Content-Disposition: attachment; filename="rezerwacja\.ics"$/m);
  assert.throws(() => buildMessage({ from: { name: 'A', email: 'a@gmail.com' }, to: 'b@example.com', replyTo: 'x\r\nBcc: y@z.pl', subject: 's', text: 't', html: 'h' }));
});

// ——— treści i tłumaczenia ———

test('tłumaczenia: en, de i uk mają wszystkie klucze', () => {
  assert.deepEqual(missingKeys('en'), []);
  assert.deepEqual(missingKeys('de'), []);
  assert.deepEqual(missingKeys('uk'), []);
  assert.equal(t('fr', 'submit'), 'Rezerwuję', 'nieznany język → polski');
});

test('ukraiński: odmiana liczby osób, czas, data', () => {
  const cases = { 1: '1 особа', 2: '2 особи', 4: '4 особи', 5: '5 осіб', 11: '11 осіб', 12: '12 осіб', 21: '21 особа', 22: '22 особи', 25: '25 осіб' };
  for (const [n, want] of Object.entries(cases)) assert.equal(formatPeople(Number(n), 'uk'), want);
  assert.equal(formatDuration(150, 'uk'), '2,5 год.');
  assert.match(formatLongDate('2026-12-04', 'uk'), /4 грудня 2026/);
});

test('mail po ukraińsku: bez polskich tekstów, przyciski zmiany i odwołania', () => {
  const cancelUrl = `${ORIGIN}/odwolaj/#${TOKEN}`;
  const m = confirmationEmail({ reservation: { ...RES, guest_name: 'Олена', lang: 'uk' }, restaurant: RESTAURANT, cancelUrl, cancelMinBefore: 120, lang: 'uk' });
  assert.match(m.subject, /^Столик у Alticcio: .*4 грудня, 19:30$/);
  assert.ok(m.text.includes('за 2 год. до візиту'));
  assert.ok(m.html.includes(`href="${changeUrlFrom(cancelUrl)}"`) && m.html.includes('Змінити термін'));
  assert.ok(!/Cześć|rezerwacja|Zadzwoń|osoby|osób/.test(m.text + m.html), 'bez polskich tekstów');
  assert.ok(m.html.startsWith('<!doctype html>\n<html lang="uk">'));
});

test('formaty w trzech językach', () => {
  assert.equal(formatPeople(2, 'en'), '2 people');
  assert.equal(formatPeople(1, 'de'), '1 Person');
  assert.equal(formatDuration(90, 'en'), '1.5 h');
  assert.equal(formatDuration(150, 'de'), '2,5 Std.');
  assert.equal(formatDuration(90), '1,5 godz.');
  assert.match(formatLongDate('2026-12-04', 'de'), /Freitag, 4\. Dezember 2026/);
});

test('mail po niemiecku: przyciski zmiany i odwołania, reguła, bez polskich tekstów', () => {
  const cancelUrl = `${ORIGIN}/odwolaj/#${TOKEN}`;
  const m = confirmationEmail({ reservation: RES, restaurant: RESTAURANT, cancelUrl, cancelMinBefore: 120, lang: 'de' });
  assert.match(m.subject, /^Ihr Tisch im Alticcio: Fr\., 4\. Dezember, 19:30 Uhr$/);
  assert.ok(m.html.includes(`href="${changeUrlFrom(cancelUrl)}"`) && m.html.includes(`href="${cancelUrl}"`));
  assert.ok(m.text.includes('bis 2 Std. vor Ihrem Besuch'));
  assert.ok(!/Cześć|rezerwacja|Zadzwoń/.test(m.text + m.html), 'bez polskich tekstów');
  assert.ok(m.html.startsWith('<!doctype html>\n<html lang="de">'));
  assert.equal(changeUrlFrom(cancelUrl), `${ORIGIN}/odwolaj/?zmien#${TOKEN}`);
});

test('maile do restauracji escapują dane gościa', () => {
  const evil = { id: 'i', kind: 'exclusive', date: '2026-12-20', time: null, party_size: 40, guest_name: '<b>x</b>', guest_phone: '+48600100200', guest_email: 'a@b.pl', message: '<script>', lang: 'pl' };
  const r = inquiryRestaurantEmail({ inquiry: evil, restaurant: RESTAURANT });
  assert.ok(!r.html.includes('<script>') && !r.html.includes('<b>x</b>'));
  const g = inquiryGuestEmail({ inquiry: evil, restaurant: RESTAURANT });
  assert.ok(!g.html.includes('script') && !g.text.includes('<script>'), 'treść wiadomości gościa nie wraca w mailu do gościa');
  const d = digestEmail({ digest: { date: '2026-12-04', restaurant: RESTAURANT, reservations: [{ time: '19:00', end_time: '21:00', party_size: 2, table_label: '<i>', guest_name: '<img>', guest_phone: null, comment: '<x>', source: 'walk_in', no_shows: 0, note: null }], closures: [], new_inquiries: 0 } });
  assert.ok(!d.html.includes('<img>') && !d.html.includes('<x>') && d.text.includes('z ulicy'));
});
