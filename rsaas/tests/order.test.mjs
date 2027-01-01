// Testy /api/order i /api/order-cancel (zamówienia jedzenia). Bez sieci: Turnstile, Supabase i push podmienione,
// maile trafiają do atrapy. Bazę udają atrapy według kontraktu RPC; reguły SQL pilnuje supabase/tests/orders_0012_test.sql.
// Uruchom: node --test rsaas/tests/order.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createHmac, randomBytes } from 'node:crypto';
import { handleApi } from '../server/api.js';
import { parseOrder } from '../server/order-handler.js';
import { formatMoney, orderRestaurantEmail, orderCancelledEmail, orderGuestEmail } from '../server/order-email.js';
import { orderPush, orderCancelledPush } from '../server/push-messages.js';

const ORIGIN = 'https://pizzeria.example.com';
const ENV = {
  RESTAURANT_SLUG: 'pizzeria-test',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret',
};
const RESTAURANT = { name: 'Pizzeria Test', address: 'ul. Testowa 1, Testowo', phone: '600 000 000' };
const REQ = '3f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b';
const tokenFor = (id) => createHmac('sha256', ENV.SUPABASE_SECRET_KEY).update(`order-token:v1:${ENV.RESTAURANT_SLUG}:${id}`).digest('hex');

const valid = () => ({
  requestId: REQ, mode: 'delivery', when: 'asap',
  lines: [{ item: 'margherita', size: '32', options: ['ser', 'sos'], qty: 2, note: 'bez bazylii' }],
  name: 'Zofia Testowa', phone: '600 100 200', email: 'Zofia@Example.com',
  address: { street: 'Sekretna 7', flat: '3', city: 'Testowo', note: 'domofon popsuty' },
  payment: 'cash', comment: 'proszę pokroić', expectedTotal: 8450, acceptedRules: true,
  turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', ref: 'Google',
});

const view = (extra = {}) => ({
  number: 12, status: 'new', mode: 'delivery', when: 'asap', eta: null,
  lines: [{ name: 'Margherita', size_label: '32 cm', options: ['Ser', 'Sos'], qty: 2, note: 'bez bazylii', total: 7750 }],
  subtotal: 7750, delivery_fee: 700, total: 8450, payment: 'cash', created_at: '2026-12-31T12:00:00Z',
  reject_reason: null, cancellable: true, overdue: false, ...extra,
});
const full = (extra = {}) => ({
  ...view(), id: 'o1', day: '2026-12-31', guest_name: 'Zofia Testowa', guest_phone: '+48600100200', guest_email: 'zofia@example.com',
  address: { street: 'Sekretna 7', flat: '3', city: 'Testowo', note: 'domofon popsuty' }, comment: 'proszę pokroić', ref: 'google', accepted_at: null, ...extra,
});
const created = () => ({ ok: true, created: true, order: view(), restaurant: RESTAURANT });
const claimed = () => ({ ok: true, order: full(), restaurant: RESTAURANT, notify_email: 'kuchnia@example.com' });
const cancelClaim = (c = true) => ({ ok: true, claimed: c, order: view({ status: 'cancelled', cancellable: false }), restaurant: RESTAURANT, notify_email: 'kuchnia@example.com' });

let calls; let rpc; let mails; let mailFail; let pushStatus; let pending; let logs;
const realFetch = globalThis.fetch;
const realError = console.error;

beforeEach(() => {
  calls = []; mails = []; pending = []; logs = []; mailFail = () => false; pushStatus = 201;
  rpc = { create_order: created(), claim_order_notice: claimed(), report_order_notice: { ok: true } };
  console.error = (...a) => logs.push(a.map(String).join(' '));
  globalThis.fetch = async (url, init) => {
    url = String(url);
    calls.push({ url, init });
    if (url.includes('turnstile')) return Response.json({ success: true });
    if (url.startsWith('https://push.example.test/')) return new Response(null, { status: pushStatus });
    const name = url.split('/rpc/')[1];
    const out = typeof rpc[name] === 'function' ? rpc[name](JSON.parse(init.body)) : rpc[name];
    if (out instanceof Response) return out;
    return Response.json(out ?? {});
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

const mailer = {
  channel: 'test',
  async send(m) {
    mails.push(m);
    if (mailFail(m)) throw new Error(`SMTP 550 ${m.to}`);
  },
};

const post = (path, body, origin = ORIGIN) => new Request(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin },
  body: JSON.stringify(body),
});
async function api(req, env = ENV) {
  const res = await handleApi({ request: req, env, waitUntil: (p) => pending.push(p) }, { brand: { accent: '#C41E1E' }, mailer });
  const body = await res.json();
  await Promise.all(pending);
  return { status: res.status, body };
}
const order = (patch = {}, env) => api(post('/api/order', { ...valid(), ...patch }), env);
const cancel = (token = 'ab'.repeat(32), env) => api(post('/api/order-cancel', { token }), env);
const rpcCalls = (name) => calls.filter((c) => c.url.endsWith(`/rpc/${name}`)).map((c) => JSON.parse(c.init.body));
const toKitchen = () => mails.filter((m) => m.to === 'kuchnia@example.com');
const toGuest = () => mails.filter((m) => m.to === 'zofia@example.com');

/** Env z włączonym push i jednym telefonem obsługi. */
function withPush() {
  const pair = () => { const e = createECDH('prime256v1'); e.generateKeys(); return e; };
  const vapid = pair();
  rpc.push_targets = [{ endpoint: 'https://push.example.test/dev/0', p256dh: pair().getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }];
  rpc.push_report = { ok: true };
  return { ...ENV, VAPID_PUBLIC_KEY: vapid.getPublicKey().toString('base64url'), VAPID_PRIVATE_KEY: vapid.getPrivateKey().toString('base64url'), VAPID_SUBJECT: 'mailto:agencja@example.com' };
}
const pushCalls = () => calls.filter((c) => c.url.startsWith('https://push.example.test/'));

test('pełna ścieżka: create → claim → mail do restauracji i gościa, push, report; odpowiedź bez danych gościa', async () => {
  const env = withPush();
  const { status, body } = await order({}, env);
  assert.equal(status, 200);
  const token = tokenFor(REQ);
  assert.deepEqual(body, { ok: true, order: view(), token, email: 'sent', notified: true });
  assert.ok(!/Zofia|600100200|zofia@|Sekretna|pokroić/.test(JSON.stringify(body)), 'nic z ORDER_FULL');

  assert.deepEqual(rpcCalls('create_order')[0], {
    p_slug: 'pizzeria-test', p_request_id: REQ, p_token: token,
    p_order: {
      mode: 'delivery', when: 'asap', lines: [{ item: 'margherita', size: '32', options: ['ser', 'sos'], qty: 2, note: 'bez bazylii' }],
      name: 'Zofia Testowa', phone: '+48600100200', email: 'zofia@example.com',
      address: { street: 'Sekretna 7', flat: '3', city: 'Testowo', note: 'domofon popsuty' },
      payment: 'cash', comment: 'proszę pokroić', expected_total: 8450, ref: 'google',
    },
  });
  assert.deepEqual(rpcCalls('claim_order_notice'), [{ p_slug: 'pizzeria-test', p_token: token }]);
  assert.deepEqual(rpcCalls('report_order_notice'), [{ p_slug: 'pizzeria-test', p_token: token, p_kind: 'new', p_sent: true }]);
  assert.equal(pushCalls().length, 1);

  const [kitchen] = toKitchen();
  assert.equal(kitchen.subject, 'Zamówienie nr 12: dowóz, 84,50 zł, jak najszybciej');
  assert.equal(kitchen.replyTo, 'zofia@example.com');
  for (const part of ['2 × Margherita (32 cm)', 'dodatki: Ser, Sos', 'uwaga: bez bazylii', 'Dowóz: 7,00 zł', 'Razem: 84,50 zł', 'gotówką', 'Zofia Testowa', 'Sekretna 7 m. 3, Testowo', 'domofon popsuty', 'proszę pokroić']) {
    assert.ok(kitchen.text.includes(part), part);
  }
  assert.ok(kitchen.html.includes('href="tel:+48600100200"'));

  const [guest] = toGuest();
  assert.ok(guest.text.includes('Dostaliśmy zamówienie, restauracja jeszcze je potwierdzi'));
  assert.ok(guest.text.includes(`${ORIGIN}/zamowienie/#${token}`) && guest.html.includes(`${ORIGIN}/zamowienie/#${token}`));
  assert.ok(guest.text.includes('600 000 000') && guest.text.includes('84,50 zł'));
  for (const secret of ['Zofia', 'bazylii', 'pokroić', 'Sekretna', 'domofon', '600100200']) {
    assert.ok(!(guest.subject + guest.text + guest.html).includes(secret), `mail do gościa zawiera „${secret}”`);
  }
  assert.equal(logs.length, 0);
});

test('slug z treści ignorowany, ceny w pozycji i nieznane pola nie idą do bazy', async () => {
  await order({ slug: 'inna', p_slug: 'inna', total: 1, lines: [{ item: 'margherita', options: [], qty: 1, price: 1, total: 1 }] });
  const args = rpcCalls('create_order')[0];
  assert.equal(args.p_slug, 'pizzeria-test');
  assert.deepEqual(args.p_order.lines, [{ item: 'margherita', size: null, options: [], qty: 1, note: null }]);
  assert.ok(!('total' in args.p_order));
});

test('token: ten sam requestId (także wielkimi literami) → ten sam, inny → inny', async () => {
  const a = (await order()).body.token;
  const b = (await order({ requestId: REQ.toUpperCase() })).body.token;
  const c = (await order({ requestId: '4f0b8a4e-1c2d-4e5f-9a6b-7c8d9e0f1a2b' })).body.token;
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('powtórka: bez drugiego maila', async () => {
  rpc.create_order = { ...created(), created: false };
  rpc.claim_order_notice = { ok: false, error: 'already_sent' };
  const { status, body } = await order();
  assert.equal(status, 200);
  assert.deepEqual([body.email, body.notified], ['skipped', true]);
  assert.equal(mails.length, 0);
  assert.equal(rpcCalls('report_order_notice').length, 0);
});

test('powtórka po nieudanym mailu do restauracji: idzie tylko mail do restauracji', async () => {
  rpc.create_order = { ...created(), created: false };
  const { body } = await order();
  assert.deepEqual([body.email, body.notified], ['skipped', true]);
  assert.equal(toKitchen().length, 1);
  assert.equal(toGuest().length, 0);
});

test('claim bez odpowiedzi bazy → notified: false, 200, bez maili', async () => {
  rpc.claim_order_notice = () => new Response('{}', { status: 500 });
  const { status, body } = await order();
  assert.equal(status, 200);
  assert.deepEqual([body.email, body.notified], ['skipped', false]);
  assert.equal(mails.length, 0);
});

test('mail do restauracji padł: push dotarł → notified true; bez działającego pusha → false; report p_sent: false', async () => {
  mailFail = (m) => m.to === 'kuchnia@example.com';
  const env = withPush();
  let r = await order({}, env);
  assert.deepEqual([r.status, r.body.notified, r.body.email], [200, true, 'sent']);
  assert.equal(rpcCalls('report_order_notice')[0].p_sent, false);

  pushStatus = 500;
  r = await order({}, env);
  assert.deepEqual([r.status, r.body.notified], [200, false]);
  r = await order(); // push wyłączony
  assert.deepEqual([r.status, r.body.notified], [200, false]);
  assert.ok(!logs.join('\n').includes('@example.com'), 'bez adresów w logach');
});

test('mail do gościa padł → failed; gość bez adresu → skipped', async () => {
  mailFail = (m) => m.to === 'zofia@example.com';
  let r = await order();
  assert.deepEqual([r.status, r.body.email, r.body.notified], [200, 'failed', true]);
  mails = [];
  rpc.claim_order_notice = { ...claimed(), order: full({ guest_email: null }) };
  r = await order({ email: null });
  assert.equal(r.body.email, 'skipped');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].replyTo, undefined);
});

test('mapowanie błędów z bazy', async () => {
  const cases = [
    [{ error: 'invalid' }, 422, { error: 'invalid' }],
    [{ error: 'price_changed', total: 9000 }, 409, { error: 'price_changed', total: 9000 }],
    [{ error: 'unavailable', item: 'margherita' }, 409, { error: 'unavailable', item: 'margherita' }],
    [{ error: 'closed' }, 409, { error: 'closed' }],
    [{ error: 'min_total', min_total: 4000 }, 409, { error: 'min_total', min_total: 4000 }],
    [{ error: 'disabled' }, 409, { error: 'disabled' }],
    [{ error: 'limit' }, 429, { error: 'limit' }],
    [{ error: 'not_found' }, 500, { error: 'server' }],
    [{ error: 'not_configured' }, 500, { error: 'server' }],
  ];
  for (const [fromDb, status, expected] of cases) {
    rpc.create_order = { ok: false, ...fromDb };
    const r = await order();
    assert.equal(r.status, status, fromDb.error);
    assert.deepEqual(r.body, { ok: false, ...expected }, fromDb.error);
  }
  assert.equal(mails.length, 0);
  assert.equal(rpcCalls('claim_order_notice').length, 0);
});

test('brak migracji 0012 (RPC 404) → /api/order 502, a /api/reserve działa', async () => {
  rpc.create_order = () => new Response('{"code":"PGRST202"}', { status: 404 });
  const r = await order();
  assert.deepEqual([r.status, r.body], [502, { ok: false, error: 'server' }]);
  rpc.create_reservation = { ok: true, created: false, reservation: { id: 'r1' } };
  const res = await api(post('/api/reserve', {
    requestId: REQ, date: '2026-12-04', time: '19:30', party: 2, duration: 120, name: 'Anna', phone: '600100200',
    email: 'anna@example.com', acceptedRules: true, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
  }));
  assert.equal(res.status, 200);
});

test('obcy origin, za duże ciało, zła captcha, brak zmiennych', async () => {
  assert.equal((await api(post('/api/order', valid(), 'https://evil.example'))).status, 403);
  assert.equal((await order({ comment: 'x'.repeat(33000) })).status, 413);
  assert.equal((await api(post('/api/order-cancel', { token: 'ab'.repeat(32) }, 'https://evil.example'))).status, 403);
  assert.equal((await api(post('/api/order-cancel', { token: 'a'.repeat(600) }))).status, 413);
  assert.equal(calls.length, 0);
  assert.equal((await order({}, { ...ENV, TURNSTILE_SECRET_KEY: '' })).status, 500);
  globalThis.fetch = async () => Response.json({ success: false });
  assert.deepEqual((await order()).body, { ok: false, error: 'captcha' });
});

test('parseOrder: złe kształty → null i 400 bez żadnego połączenia', async () => {
  const line = valid().lines[0];
  const bad = [
    { lines: [{ ...line, qty: 0 }] }, { lines: [{ ...line, qty: 21 }] }, { lines: [{ ...line, qty: 2.5 }] },
    { lines: [] }, { lines: Array.from({ length: 31 }, () => line) },
    { lines: [{ ...line, options: ['ser', 'ser'] }] }, { lines: [{ ...line, item: 'Zła Nazwa' }] },
    { lines: [{ ...line, size: 'x'.repeat(61) }] }, { lines: [{ ...line, note: 'n'.repeat(141) }] },
    { requestId: 'x' }, { mode: 'table' }, { when: '25:00' }, { name: ' ' }, { name: 'x'.repeat(81) }, { phone: 'abc' },
    { email: 'zly' }, { address: null }, { address: { city: 'Testowo' } }, { address: { street: 's', city: 'c', flat: 'f'.repeat(21) } },
    { payment: 'blik' }, { comment: 'x'.repeat(301) }, { expectedTotal: 84.5 }, { expectedTotal: '8450' }, { expectedTotal: -1 },
    { acceptedRules: false }, { turnstileToken: 'x' },
  ];
  for (const patch of bad) {
    assert.equal(parseOrder({ ...valid(), ...patch }), null, JSON.stringify(patch).slice(0, 80));
    assert.equal((await order(patch)).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.ok(parseOrder({ ...valid(), lines: Array.from({ length: 30 }, () => ({ ...line, qty: 20 })) }));
});

test('parseOrder: puste pola jako null lub brak; odbiór bez adresu; zły ref nie blokuje', () => {
  const p = parseOrder({
    ...valid(), mode: 'pickup', when: '18:30', email: '', comment: null, ref: 'złe źródło!',
    lines: [{ item: 'sos', size: null, options: [], qty: 1 }],
  });
  assert.deepEqual([p.email, p.comment, p.ref, p.address, p.lines[0].size, p.lines[0].note], [null, null, null, null, null, null]);
  const d = parseOrder({ ...valid(), ref: undefined, address: { street: 'Sekretna 7', flat: null, city: 'Testowo', note: null } });
  assert.deepEqual([d.address.flat, d.address.note, d.ref], [null, null, null]);
});

test('HTML i podział linii w imieniu, notatce i adresie nie przechodzą do HTML ani nagłówków', async () => {
  const evil = '"><img onerror=alert(1)><script>x</script>\r\nBcc: z@example.com';
  const parsed = parseOrder({ ...valid(), name: evil.slice(0, 80), lines: [{ ...valid().lines[0], note: evil }], address: { street: evil, city: 'Testowo' } });
  for (const v of [parsed.name, parsed.lines[0].note, parsed.address.street]) assert.ok(!/[\r\n]/.test(v));

  const dirty = full({ guest_name: parsed.name, comment: evil, address: { street: evil, city: evil, flat: null, note: evil },
    lines: [{ name: evil, size_label: evil, options: [evil], note: evil, qty: 1, total: 100 }] });
  const restaurant = { name: '<script>', address: evil, phone: '"><img onerror=1>' };
  for (const m of [
    orderRestaurantEmail({ order: dirty, restaurant }),
    orderGuestEmail({ order: dirty, restaurant, url: `${ORIGIN}/zamowienie/#x` }),
    orderCancelledEmail({ order: dirty, restaurant }),
  ]) {
    assert.ok(!m.html.includes('<script') && !m.html.includes('<img'), 'HTML wstrzyknięty');
    assert.ok(!/[\r\n]/.test(m.subject), 'temat w jednej linii');
  }
  rpc.claim_order_notice = { ...claimed(), order: dirty };
  await order({ name: 'Anna\r\nBcc: z@example.com' });
  assert.ok(!/[\r\n]/.test(toKitchen()[0].subject + (toKitchen()[0].replyTo ?? '')));
});

test('push i mail o anulowaniu bez danych gościa; formatMoney', () => {
  assert.equal(formatMoney(8450), '84,50 zł');
  assert.equal(formatMoney(5), '0,05 zł');
  assert.deepEqual(orderPush(full()), { title: 'Nowe zamówienie', body: 'nr 12: dowóz, jak najszybciej', url: '/panel/' });
  assert.equal(orderCancelledPush(full({ mode: 'pickup', when: '18:30' })).body, 'nr 12: odbiór, na 18:30');
  assert.equal(orderPush(full({ number: 'Zofia', mode: 'toString' })).body, 'Szczegóły w panelu.');
  assert.equal(orderPush(undefined).body, 'Szczegóły w panelu.');
  const m = orderCancelledEmail({ order: full(), restaurant: RESTAURANT });
  const all = JSON.stringify([orderPush(full()), orderCancelledPush(full()), m]);
  assert.ok(!/Zofia|600100200|zofia@|Sekretna|pokroić|bazylii/.test(all));
});

test('anulowanie: pierwszy raz mail, push i report; drugi raz bez maila', async () => {
  const env = withPush();
  const token = 'ab'.repeat(32);
  rpc.claim_order_cancel = cancelClaim(true);
  let r = await cancel(token, env);
  assert.deepEqual(r.body, { ok: true, order: cancelClaim().order, restaurant: RESTAURANT, notified: true });
  assert.deepEqual(rpcCalls('claim_order_cancel'), [{ p_slug: 'pizzeria-test', p_token: token }]);
  assert.equal(mails[0].subject, 'ANULOWANE: zamówienie nr 12');
  assert.equal(pushCalls().length, 1);
  assert.deepEqual(rpcCalls('report_order_notice'), [{ p_slug: 'pizzeria-test', p_token: token, p_kind: 'cancelled', p_sent: true }]);

  rpc.claim_order_cancel = cancelClaim(false);
  r = await cancel(token, env);
  assert.deepEqual([r.status, r.body.notified], [200, true]);
  assert.equal(mails.length, 1);
  assert.equal(pushCalls().length, 1);
});

test('anulowanie: mail padł bez pusha → notified false; za późno, cudzy token, brak odpowiedzi', async () => {
  rpc.claim_order_cancel = cancelClaim(true);
  mailFail = () => true;
  const r = await cancel();
  assert.deepEqual([r.status, r.body.notified], [200, false]);
  assert.equal(rpcCalls('report_order_notice')[0].p_sent, false);

  rpc.claim_order_cancel = { ok: false, error: 'too_late' };
  assert.deepEqual((await cancel()).body, { ok: false, error: 'too_late' });
  assert.equal((await cancel()).status, 409);
  rpc.claim_order_cancel = { ok: false, error: 'not_found' };
  assert.equal((await cancel()).status, 404);
  rpc.claim_order_cancel = () => new Response('{}', { status: 500 });
  assert.equal((await cancel()).status, 502);
  assert.equal((await cancel('zly')).status, 400);
});
