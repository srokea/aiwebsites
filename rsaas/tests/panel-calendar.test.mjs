import test from 'node:test';
import assert from 'node:assert/strict';
import { shortDay, shortcuts, monthCells } from '../client/panel-calendar.js';

test('kalendarz: miesiąc zaczyna się od poniedziałku i ma wszystkie dni', () => {
  const jan = monthCells('2027-01');       // 1 stycznia 2027 to piątek
  assert.deepEqual(jan.slice(0, 5), [null, null, null, null, '2027-01-01']);
  assert.equal(jan.at(-1), '2027-01-31');
  assert.equal(monthCells('2028-02').at(-1), '2028-02-29');
  assert.equal(monthCells('2026-12').at(-1), '2026-12-31');
});

test('kalendarz: skróty bez powtórzeń, sobota zawsze przed nami', () => {
  assert.deepEqual(shortcuts('2027-01-04').map((x) => x[1]), ['2027-01-04', '2027-01-05', '2027-01-09']);
  assert.deepEqual(shortcuts('2027-01-01').map((x) => x[0]), ['Dziś', 'Jutro'], 'piątek: jutro to sobota');
  assert.deepEqual(shortcuts('2027-01-02').map((x) => x[0]), ['Dziś', 'Jutro'], 'sobota');
  assert.deepEqual(shortcuts('2027-01-03').map((x) => x[1]), ['2027-01-03', '2027-01-04', '2027-01-09'], 'niedziela');
});

test('kalendarz: krótki napis na przycisku', () => {
  assert.equal(shortDay('2027-01-01', '2027-01-01'), 'Dziś, 1 sty');
  assert.equal(shortDay('2027-01-01', '2026-12-31'), 'Jutro, 1 sty');
  assert.match(shortDay('2027-01-11', '2027-01-01'), /^Pon\.?, 11 sty$/);
  assert.match(shortDay('2027-01-11', '2026-12-01'), / 2027$/);
});
