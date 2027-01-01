import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttempt } from '../client/attempt.js';
import { captchaKey } from '../server/http.js';

const make = () => { let n = 0; return createAttempt(() => `id-${++n}`); };
const A = { date: '2027-02-01', time: '18:00', party: 2 };

test('błąd serwera albo sieci: te same dane wysłane drugi raz mają ten sam numer (bez drugiej rezerwacji)', () => {
  for (const code of ['server', 'network', 'captcha']) {
    const a = make();
    const first = a.idFor(A);
    a.settle(code);
    assert.equal(a.idFor({ ...A }), first, code);
  }
});

test('po błędzie gość zmienia godzinę: nowy numer, więc nie dostanie potwierdzenia starej', () => {
  const a = make();
  const first = a.idFor(A);
  a.settle('network');
  assert.notEqual(a.idFor({ ...A, time: '20:00' }), first);
});

test('odmowa z bazy (termin zajęty) kończy próbę', () => {
  const a = make();
  const first = a.idFor(A);
  a.settle('slot_taken');
  assert.notEqual(a.idFor(A), first);
});

test('Turnstile: ta sama próba z nowym tokenem dostaje nowy klucz, z tym samym tokenem ten sam', async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  assert.equal(await captchaKey(id, 'token-1'), await captchaKey(id, 'token-1'));
  assert.notEqual(await captchaKey(id, 'token-1'), await captchaKey(id, 'token-2'));
});
