// Wyszukiwarka i liczby dnia w panelu: czyste funkcje, bez DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRows } from '../client/panel-search.js';
import { dayNumbers } from '../client/panel-home.js';

const row = (x) => ({ id: x.guest_name, status: 'confirmed', party_size: 2, guest_phone: '+48500600700', table_label: '1', table_ids: [1], start_time: '18:00', end_time: '19:30', ...x });
const rows = [
  row({ guest_name: 'Łucja K.' }),
  row({ guest_name: 'Adam B.', guest_phone: '+48999104171', table_label: '6 + 7', table_ids: [6, 7], party_size: 8 }),
  row({ guest_name: 'Adam C.', status: 'cancelled', table_label: '6', table_ids: [6] }),
  row({ guest_name: 'Gość z ulicy', source: 'walk_in', start_time: '20:00', guest_phone: null, table_label: '12', table_ids: [12] }),
];
const names = (q) => matchRows(rows, q).map((r) => r.guest_name);

test('wyszukiwarka: imię bez względu na wielkość liter, bez anulowanych', () => {
  assert.deepEqual(names('łuc'), ['Łucja K.']);
  assert.deepEqual(names(' ADAM '), ['Adam B.']);
  assert.deepEqual(names(''), []);
});

test('wyszukiwarka: krótka liczba to stolik (także w zestawie), dłuższa to telefon', () => {
  assert.deepEqual(names('7'), ['Adam B.']);
  assert.deepEqual(names('1'), ['Łucja K.']);
  assert.deepEqual(names('104 171'), ['Adam B.']);
});

test('liczby dnia: bez anulowanych i gości z ulicy, najbliższa rezerwacja tylko dziś', () => {
  const list = [...rows, row({ guest_name: 'Ewa', start_time: '19:15' })];
  assert.deepEqual(dayNumbers(list, null), { bookings: 3, guests: 12, next: null });
  assert.equal(dayNumbers(list, 17 * 60).next, '18:00');
  assert.equal(dayNumbers(list, 18 * 60 + 1).next, '19:15');
  assert.equal(dayNumbers(list, 19 * 60 + 30).next, null);
});
