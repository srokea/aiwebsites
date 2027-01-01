// Kalendarz panelu, łączone stoliki, sale: logika bez DOM-u. node --test rsaas/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { hourRange, dayBlocks, hourTiles, rowState, endsAt, closureTouches, tableRows, slotAt, listGroups } from '../client/agenda.js';
import { openTables, freeTables, daySlots, freeUntil, hhmm, walkInOptions, seatSlot, seatOptions } from '../client/phone-slots.js';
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
  assert.equal(at(44), 'late');
  assert.equal(at(45), 'seated', 'nikt nic nie kliknął: przyjmujemy, że siedzą');
  assert.equal(at(75, { eta_min: 30 }), 'seated');
  assert.equal(at(119), 'seated');
  assert.equal(at(120), 'ended', 'po końcu rezerwacji stolik zwalnia się sam');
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

test('plan: goście, którzy wyszli, zwalniają stolik; zapowiedziane spóźnienie czeka, bez kliknięcia robi się zajęty', () => {
  const state = (r, at) => tableStates(tables, [r], { at, live: true, graceMin: 15 }).get(1).state;
  assert.equal(state(row([1], '17:00', '19:00', { arrived_at: 'x' }), 1050), 'seated');
  assert.equal(state(row([1], '17:00', '19:00', { arrived_at: 'x', left_at: 'x' }), 1050), 'free');
  const quiet = row([1], '17:00', '19:00');
  assert.deepEqual([1019, 1034, 1035, 1064, 1065, 1139, 1140].map((at) => state(quiet, at)), ['reserved', 'reserved', 'late', 'late', 'seated', 'seated', 'free']);
  assert.equal(state(row([1], '17:00', '19:00', { eta_min: 30 }), 1050), 'reserved');
});

test('teraz w Warszawie i odmiana słowa „rezerwacja”', () => {
  assert.equal(nowMinutes(new Date('2026-12-14T18:05:00Z')), 19 * 60 + 5);
  assert.equal(nowMinutes(new Date('2026-07-14T22:05:00Z')), 5);
  assert.deepEqual([1, 2, 5, 12, 22].map(formatReservations), ['1 rezerwacja', '2 rezerwacje', '5 rezerwacji', '12 rezerwacji', '22 rezerwacje']);
});

test('widok stolików: wiersz na stolik, zsunięte obok siebie to jeden blok, rozdzielone powtarzają się', () => {
  const t = (n, room = null) => ({ id: n, label: String(n), seats: 4, room });
  const list = [t(1), t(2), t(3), t(4, 'Ogródek')];
  const near = row([1, 2], '17:00', '19:00'); const far = row([1, 3], '19:00', '21:00'); const single = row([2], '19:30', '21:00');
  const rows = tableRows(list, [near, far, single]);
  assert.deepEqual(rows.map((x) => [x.label, x.blocks.map((b) => [b.r.id, b.span])]), [
    ['1', [[near.id, 2], [far.id, 1]]], ['2', [[single.id, 1]]], ['3', [[far.id, 1]]], ['4', []],
  ]);
  const joinedRooms = row([3, 4], '12:00', '13:00');       // różne sale: między wierszami jest nagłówek, więc dwa bloki
  assert.deepEqual(tableRows(list, [joinedRooms]).map((x) => x.blocks.length), [0, 0, 1, 1]);
});

test('widok stolików: nakładające się rozszerzają wiersz, usunięty stolik nie gubi rezerwacji', () => {
  const list = [{ id: 1, label: '1', seats: 2 }];
  const rows = tableRows(list, [row([1], '17:00', '19:00'), row([1], '18:00', '20:00', { status: 'cancelled' }), row([99], '18:00', '20:00')]);
  assert.deepEqual(rows.map((x) => [x.label, x.table?.id ?? null, x.lanes, x.blocks.length]), [['1', 1, 2, 2], ['99', null, 1, 1]]);
});

test('puste miejsce przy stoliku: pół godziny, ale nie wcześniej niż koniec poprzedniej rezerwacji', () => {
  assert.equal(slotAt(1100, []), 1080);
  assert.equal(slotAt(1100, [{ start: 960, end: 1095 }]), 1095);
  assert.equal(slotAt(1100, [{ start: 1140, end: 1200 }]), 1080);
});

test('lista: każda rezerwacja w jednym miejscu, siedzący od najbliższego końca, inny dzień to same godziny', () => {
  const states = {};
  const mk = (from, to, state) => { const r = row([1], from, to); states[r.id] = state; return r; };
  const late = mk('17:30', '19:30', 'late'); const soon = mk('18:30', '20:00', 'planned'); const waiting = mk('17:55', '19:00', 'planned');
  const long = mk('16:00', '20:00', 'seated'); const short = mk('17:00', '18:30', 'seated'); const later = mk('20:15', '22:00', 'planned'); const gone = mk('12:00', '13:00', 'left');
  const rows = [later, gone, long, short, soon, waiting, late];
  const stateOf = (r) => states[r.id];
  const g = listGroups(rows, { now: 1080, stateOf });
  const ids = (l) => l.map((r) => r.id);
  assert.deepEqual([ids(g.late), ids(g.soon), ids(g.seated), g.hours.map((x) => [x.hour, ids(x.rows)]), ids(g.done)],
    [[late.id], [waiting.id, soon.id], [short.id, long.id], [[20, [later.id]]], [gone.id]]);
  assert.deepEqual(ids(listGroups(rows, { now: 1080, stateOf, soon: 15 }).soon), [waiting.id], 'próg z ustawień');
  const other = listGroups(rows, { now: null, stateOf });
  assert.equal(other.hours.reduce((n, x) => n + x.rows.length, 0), rows.length);
  assert.equal(other.late.length + other.soon.length + other.seated.length + other.done.length, 0);
});

test('gość z ulicy przy pełnej sali: stolik na krócej i najbliższy wolny', () => {
  const list = [{ id: 1, label: '1', seats: 2 }, { id: 2, label: '2', seats: 4 }, { id: 3, label: '3', seats: 1 }];
  const rows = [row([1], '17:30', '18:20'), row([1], '20:00', '22:00'), row([2], '18:45', '21:00')];
  const at = (x) => walkInOptions(list, rows, { now: 1080, party: 2, duration: 60, ...x });
  assert.deepEqual([at().partial.table.id, at().partial.until, at().partial.minutes], [2, '18:45', 45]);
  assert.deepEqual([at().next.table.id, at().next.time], [1, '18:20']);
  assert.equal(at({ now: 1110, duration: 15 }).partial, null);            // 15 min to za mało, żeby proponować
  assert.equal(at({ party: 4, duration: 240 }).next.time, '21:00');
  assert.deepEqual(at({ party: 9 }), { partial: null, next: null });
  assert.equal(at({ closes: 1150 }).next, null);                          // 18:20 + 60 min to już po zamknięciu o 19:10
  assert.equal(at({ closes: 1160 }).next.time, '18:20');
});

test('grupa większa niż każdy stolik: godzina wolna, gdy wolne stoliki mają razem dość miejsc', () => {
  const list = [{ id: 1, label: '1', seats: 4 }, { id: 2, label: '2', seats: 6 }];
  const slots = daySlots(list, [row([1], '18:00', '19:00')], { opens_min: 1020, closes_min: 1200 }, { duration: 60, party: 10, together: true });
  assert.deepEqual(slots.map((x) => [x.time, x.free]), [['17:00', 1], ['17:30', 0], ['18:00', 0], ['18:30', 0], ['19:00', 1]]);
});

test('ktoś siada od zaraz: pełny czas albo do następnej rezerwacji, najmniejszy pasujący stolik pierwszy', () => {
  const t = (n, seats) => ({ id: n, label: String(n), seats });
  const list = [t(1, 8), t(2, 4), t(3, 2), t(4, 4), t(5, 4)];
  const rows = [row([2], '19:00', '21:00'), row([4], '17:00', '19:00'), row([5], '18:10', '20:00')];
  const when = { now: 1080, duration: 120 };
  assert.deepEqual(seatSlot(list[0], rows, when), { minutes: 120, end: '20:00', next: null });
  assert.deepEqual(seatSlot(list[1], rows, when), { minutes: 55, end: '18:55', next: '19:00' });
  assert.equal(seatSlot(list[3], rows, when), null, 'zajęty');
  assert.equal(seatSlot(list[4], rows, when), null, 'za 10 minut ktoś przychodzi');
  assert.deepEqual(seatOptions(list, rows, { ...when, party: 2 }).map((x) => [x.table.id, x.next]), [[3, null], [1, null], [2, '19:00']], 'stolik z bliską rezerwacją na końcu');
  assert.deepEqual(seatSlot(list[1], rows, { now: 1080, duration: 30, soon: 90 }), { minutes: 30, end: '18:30', next: '19:00' }, 'zdążą wyjść, ale ostrzegamy');
  assert.equal(seatSlot(list[1], rows, { now: 1080, duration: 30, soon: 45 }).next, null);
  assert.deepEqual(seatOptions(list, rows, { ...when, party: 9 }), []);
  assert.equal(seatSlot(list[0], [], { now: 1410, duration: 60 }).end, '00:30', 'po północy');
});
