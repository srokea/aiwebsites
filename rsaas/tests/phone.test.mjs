// Testy prettyPhone (wyświetlanie numerów w panelu). Uruchom: node --test rsaas/tests/phone.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prettyPhone } from '../client/phone.js';

test('polski numer bez zmian: +48 xxx xxx xxx', () => {
  assert.equal(prettyPhone('+48600100200'), '+48 600 100 200');
});

test('zagraniczne: kod kraju + grupy po 3', () => {
  assert.equal(prettyPhone('+380671234567'), '+380 671 234 567');
  assert.equal(prettyPhone('+491701234567'), '+49 170 123 4567');
  assert.equal(prettyPhone('+447911123456'), '+44 791 112 3456');
  assert.equal(prettyPhone('+12025550123'), '+1 202 555 0123');
  assert.equal(prettyPhone('+420601123456'), '+420 601 123 456');
});

test('nie-numery i puste wartości wracają bez zmian', () => {
  assert.equal(prettyPhone(null), '');
  assert.equal(prettyPhone(undefined), '');
  assert.equal(prettyPhone(''), '');
  assert.equal(prettyPhone('600100200'), '600100200');
  assert.equal(prettyPhone('+48 600 100 200'), '+48 600 100 200');
});
