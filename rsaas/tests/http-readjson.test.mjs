// readJson i verifyTurnstile z rsaas/server/http.js: limit rozmiaru ciała (content-length i strumień) oraz zgodność wsteczna.
// Uruchom: node --test rsaas/tests/http-readjson.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, verifyTurnstile, siteHosts } from '../server/http.js';

const URL_ = 'https://example.test/api/x';
const hdr = { 'content-type': 'application/json', origin: 'https://example.test' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('readJson: poprawne ciało przechodzi, origin zwracany', async () => {
  const r = await readJson(new Request(URL_, { method: 'POST', headers: hdr, body: '{"a":1}' }), 100);
  assert.deepEqual(r.body, { a: 1 });
  assert.equal(r.origin, 'https://example.test');
});

test('readJson: content-length ponad limit → 413 bez czytania ciała', async () => {
  let read = false;
  const req = new Request(URL_, { method: 'POST', headers: { ...hdr, 'content-length': '5000' }, body: '{}' });
  const origText = req.text.bind(req);
  req.text = () => { read = true; return origText(); };
  const r = await readJson(req, 100);
  assert.equal(r.error.status, 413);
  assert.equal(read, false);
});

test('readJson: kłamliwy content-length i strumień ponad limit → 413, odczyt przerwany', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) { pulled++; controller.enqueue(new Uint8Array(1024).fill(32)); if (pulled > 1000) controller.close(); },
  });
  const req = new Request(URL_, { method: 'POST', headers: { ...hdr, 'content-length': '10' }, body: stream, duplex: 'half' });
  const r = await readJson(req, 4096);
  assert.equal(r.error.status, 413);
  assert.ok(pulled < 20, `odczyt przerwany wcześnie (pulled=${pulled})`);
});

test('readJson: wielobajtowe znaki liczone w bajtach; dokładnie limit przechodzi', async () => {
  const ok = JSON.stringify({ s: 'a'.repeat(10) });
  const r1 = await readJson(new Request(URL_, { method: 'POST', headers: hdr, body: ok }), new TextEncoder().encode(ok).length);
  assert.ok(r1.body);
  const pl = JSON.stringify({ s: 'ą'.repeat(10) });
  const r2 = await readJson(new Request(URL_, { method: 'POST', headers: hdr, body: pl }), pl.length);
  assert.equal(r2.error.status, 413);
});

test('readJson: obcy origin 403, zły typ 415, zły JSON 400 (jak dotąd)', async () => {
  assert.equal((await readJson(new Request(URL_, { method: 'POST', headers: { ...hdr, origin: 'https://evil.test' }, body: '{}' }))).error.status, 403);
  assert.equal((await readJson(new Request(URL_, { method: 'POST', headers: { origin: hdr.origin, 'content-type': 'text/plain' }, body: '{}' }))).error.status, 415);
  assert.equal((await readJson(new Request(URL_, { method: 'POST', headers: hdr, body: '{' }))).error.status, 400);
});

test('verifyTurnstile: bez SITE_HOST hostname bez znaczenia; z SITE_HOST musi się zgadzać', async () => {
  const answer = (data) => { globalThis.fetch = async () => Response.json(data); };
  answer({ success: true, hostname: 'cokolwiek.example' });
  assert.equal(await verifyTurnstile('t', null, null, { TURNSTILE_SECRET_KEY: 's' }), true);
  assert.equal(await verifyTurnstile('t', null, null, { TURNSTILE_SECRET_KEY: 's', SITE_HOST: 'perfectsmile.pl' }), false);
  answer({ success: true, hostname: 'perfectsmile.pl' });
  assert.equal(await verifyTurnstile('t', null, null, { TURNSTILE_SECRET_KEY: 's', SITE_HOST: 'perfectsmile.pl' }), true);
  answer({ success: false, hostname: 'perfectsmile.pl' });
  assert.equal(await verifyTurnstile('t', null, null, { TURNSTILE_SECRET_KEY: 's', SITE_HOST: 'perfectsmile.pl' }), false);
  assert.deepEqual(siteHosts({ SITE_HOST: ' A.pl , b.pl ,' }), ['a.pl', 'b.pl']);
  assert.deepEqual(siteHosts({}), []);
});
