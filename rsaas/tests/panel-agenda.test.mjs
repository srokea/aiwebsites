// Kalendarz panelu, łączone stoliki, sale: logika bez DOM-u. node --test rsaas/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { hourRange, dayBlocks, hourTiles, rowState, endsAt, closureTouches } from '../client/agenda.js';
import { openTables, freeTables, daySlots, freeUntil, hhmm } from '../client/phone-slots.js';
import { roomsOf, tableStates, atTable } from '../client/floor-plan.js';
import { nowMinutes, formatReservations } from '../client/format.js';

let id = 0;
const row = (table_ids, start_time, end_time, extra = {}) => ({
  id: `r${++id}`, table_ids, table_label: table_ids.join(' + '), start_time, end_time, party_size: 2, status: 'confirmed', source: 'online', ...extra,
});

test('zakres godzin: otwarcie poszerzone o rezerwacje spoza godzin, także po północy', () => {
  assert.deepEqual(hourRange([{ opens_min: 720, closes_min: 1320 }], []), { from: 12, to: 22 });
  assert.deepEqual(hourRange([{ opens_min: 720, closes_min: 1320 }], [row([1], '11:30', '13:00'), row([1], '22:30', '00:30')]), { from: 11, to: 25 });
  assert.equal(hourRange([], []), null);
});

test('bloki: nachodzące obok siebie, stykające się pod sobą, nowa grupa na całą szerokość', () => {
  const a = row([1], '17:00', '19:00'); const b = row([2], '17:30', '18:00'); const c = row([3], '18:00', '20:00'); const d = row([1], '20:00', '21:00');
  const by = Object.fromEntries(dayBlocks([d, c, b, a]).map((x) => [x.r.id, [x.lane, x.lanes]]));
  assert.deepEqual(by, { [a.id]: [0, 2], [b.id]: [1, 2], [c.id]: [1, 2], [d.id]: [0, 1] });
});

test('kafelki tygodnia: jedna godzina rozpoczęcia = jeden kafelek', () => {
  const tiles = hourTiles([row([1], '19:30', '21:00', { party_size: 4 }), row([2], '19:00', '21:00'), row([3], '12:15', '13:00')]);
  assert.deepEqual(tiles.map((t) => [t.hour, t.rows.length, t.guests]), [[12, 1, 2], [19, 2, 6]]);
});

test('stan rezerwacji: zapowiedziane spóźnienie, goście wyszli, po czasie, baza bez ends_at', () => {
  const start = Date.parse('2026-12-14T18:00:00Z');
  const r = (x) => row([1], '19:00', '21:00', { starts_at: '2026-12-14T18:00:00Z', ...x });
  const at = (min, x) => rowState(r(x), { now: start + min * 60000, graceMin: 15 });
  assert.equal(at(-30), 'planned');
  assert.equal(at(14), 'planned');
  assert.equal(at(15), 'late');
  assert.equal(at(20, { eta_min: 30 }), 'planned');
  assert.equal(at(45, { eta_min: 30 }), 'late');
  assert.equal(at(30, { arrived_at: 'x' }), 'seated');
  assert.equal(at(30, { source: 'walk_in' }), 'seated');
  assert.equal(at(30, { arrived_at: 'x', left_at: 'x' }), 'left');
  assert.equal(at(120, { arrived_at: 'x' }), 'ended');
  assert.equal(at(30, { status: 'cancelled' }), 'cancelled');
  assert.equal(endsAt(r()), start + 120 * 60000);
  assert.equal(endsAt(r({ ends_at: '2026-12-14T19:00:00Z' })), start + 60 * 60000);
});

test('blokada dotyczy dnia: koniec o północy nie obejmuje następnego', () => {
  const c = { from_date: '2026-12-24', from_time: '00:00', to_date: '2026-12-26', to_time: '00:00' };
  assert.deepEqual(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'].map((d) => closureTouches(c, d)), [false, true, true, false]);
  assert.equal(closureTouches({ ...c, to_time: '12:00' }, '2026-12-26'), true);
});

const tables = [{ id: 1, label: '1', seats: 2 }, { id: 2, label: '2', seats: 4, room: 'Ogródek' }, { id: 3, label: '3', seats: 4 }];

test('zsunięte stoliki: rezerwacja zajmuje wszystkie, wspólny termin wymaga obu wolnych', () => {
  const rows = [row([1, 3], '17:00', '19:00')];
  assert.deepEqual(openTables(tables, rows, { start: 1080, duration: 60 }).map((t) => t.id), [2]);
  assert.ok(atTable(rows[0], tables[2]) && !atTable(rows[0], tables[1]));
  const slots = daySlots(tables, rows, { opens_min: 1020, closes_min: 1260 }, { duration: 60, party: 8, joined: [tables[1], tables[2]] });
  assert.deepEqual(slots.filter((s) => s.free).map((s) => s.time), ['19:00', '19:30', '20:00']);
});

test('zmiana rezerwacji: jej własny termin nie blokuje samej siebie', () => {
  const r = row([2], '17:00', '19:00');
  const at = (ignoreId) => freeTables(tables, [r], { start: 1050, duration: 120, party: 3, ignoreId }).map((t) => t.id);
  assert.deepEqual(at(null), [3]);
  assert.deepEqual(at(r.id), [2, 3]);
});

test('gość z ulicy: do kiedy stolik jest wolny', () => {
  const rows = [row([1], '19:00', '21:00'), row([1], '16:00', '17:00'), row([1], '18:00', '18:30', { status: 'cancelled' })];
  assert.equal(freeUntil(tables[0], rows, 1050), '19:00');
  assert.equal(freeUntil(tables[0], rows, 1150), undefined);
  assert.equal(freeUntil(tables[1], rows, 1050), null);
  assert.equal(hhmm(1470), '00:30');
});

test('sale: stolik bez nazwy należy do „Sala 1”, kolejność ze stolików', () => {
  assert.deepEqual(roomsOf(tables).map((r) => [r.name, r.tables.length]), [['Sala 1', 2], ['Ogródek', 1]]);
});

test('plan: goście, którzy wyszli, zwalniają stolik; zapowiedziane spóźnienie nie świeci na czerwono', () => {
  const state = (r, at) => tableStates(tables, [r], { at, live: true, graceMin: 15 }).get(1).state;
  assert.equal(state(row([1], '17:00', '19:00', { arrived_at: 'x' }), 1050), 'seated');
  assert.equal(state(row([1], '17:00', '19:00', { arrived_at: 'x', left_at: 'x' }), 1050), 'free');
  assert.equal(state(row([1], '17:00', '19:00'), 1050), 'late');
  assert.equal(state(row([1], '17:00', '19:00', { eta_min: 30 }), 1050), 'reserved');
});

test('teraz w Warszawie i odmiana słowa „rezerwacja”', () => {
  assert.equal(nowMinutes(new Date('2026-12-14T18:05:00Z')), 19 * 60 + 5);
  assert.equal(nowMinutes(new Date('2026-07-14T22:05:00Z')), 5);
  assert.deepEqual([1, 2, 5, 12, 22].map(formatReservations), ['1 rezerwacja', '2 rezerwacje', '5 rezerwacji', '12 rezerwacji', '22 rezerwacje']);
});
