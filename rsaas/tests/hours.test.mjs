// Testy godzin otwarcia na stronie (rsaas/client/hours-format.js).
// Uruchom: node --test rsaas/tests/hours.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, weekFromHours, rangeText, openingSpec } from '../client/hours-format.js';

const row = (weekday, o, c) => ({ weekday, opens_min: o, closes_min: c });
// Alticcio: pn–czw 12–23, pt–sb 12–24, nd 12–22
const ALTICCIO = [1, 2, 3, 4].map((d) => row(d, 720, 1380)).concat([5, 6].map((d) => row(d, 720, 1440)), [row(7, 720, 1320)]);

test('clock: 1440 to 00:00, minuty uzupełnione zerem', () => {
  assert.equal(clock(720), '12:00');
  assert.equal(clock(1440), '00:00');
  assert.equal(clock(1355), '22:35');
  assert.equal(clock(5), '00:05');
});

test('weekFromHours: dni w kolejności, brak wiersza = zamknięte', () => {
  const week = weekFromHours([row(7, 720, 1320), row(1, 600, 900)]);
  assert.deepEqual(week[0], [600, 900]);
  assert.deepEqual(week[6], [720, 1320]);
  assert.equal(week[3], null);
});

test('weekFromHours: puste i niepoprawne dane = null (strona zostaje przy HTML-u)', () => {
  for (const bad of [null, undefined, [], 'x', {}, [row(0, 1, 2)], [row(8, 1, 2)], [row(1, 600, 600)], [row(1, 600, 1441)], [row(1, -1, 5)], [row(1, 1.5, 9)], [null]]) {
    assert.equal(weekFromHours(bad), null, JSON.stringify(bad));
  }
});

test('rangeText: zakres albo słowo „zamknięte” wg języka', () => {
  assert.equal(rangeText([720, 1440]), '12:00 – 00:00');
  assert.equal(rangeText(null, 'pl'), 'Zamknięte');
  assert.equal(rangeText(null, 'en'), 'Closed');
  assert.equal(rangeText(null, 'de'), 'Geschlossen');
  assert.equal(rangeText(null, 'uk'), 'Зачинено');
  assert.equal(rangeText(null, 'fr'), 'Zamknięte');
});

test('openingSpec: odtwarza dotychczasowy JSON-LD Alticcio', () => {
  assert.deepEqual(openingSpec(weekFromHours(ALTICCIO)), [
    { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'], opens: '12:00', closes: '23:00' },
    { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Friday', 'Saturday'], opens: '12:00', closes: '00:00' },
    { '@type': 'OpeningHoursSpecification', dayOfWeek: 'Sunday', opens: '12:00', closes: '22:00' },
  ]);
});

test('openingSpec: zamknięty dzień jest pominięty', () => {
  const spec = openingSpec(weekFromHours([row(2, 600, 1200)]));
  assert.equal(spec.length, 1);
  assert.equal(spec[0].dayOfWeek, 'Tuesday');
});
