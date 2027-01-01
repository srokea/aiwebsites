// Testy logiki planu sali (client/floor-plan.js), bez DOM-u i sieci.
// Uruchom: node --test rsaas/tests/floor-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tableSize, rotateBy, normRotation, normShape, effectiveLayout, tableStates, clampCenter, layoutPayload, minutesOf, matchRoom, etaOptions, freeSpot, resizeRoom,
  tableDrawing, seatsUsed, SHAPES,
} from '../client/floor-plan.js';

const T = (id, label, seats = 4, extra = {}) => ({ id, label, seats, pos_x: null, pos_y: null, shape: 'square', rotation: 0, ...extra });
const R = (label, start, end, extra = {}) => ({ table_label: label, start_time: start, end_time: end, status: 'confirmed', source: 'online', arrived_at: null, ...extra });
const opts = { at: minutesOf('19:00'), live: true, graceMin: 15 };

test('rozmiar: stolik mieści palec (>= ok. 44 px na sali 328 px) i rośnie z liczbą miejsc, prostokąt jest szerszy', () => {
  const small = tableSize('square', 2);
  assert.ok(small.w / 100 * 328 >= 44);
  assert.ok(tableSize('square', 8).w > small.w);
  assert.ok(tableSize('square', 30).w <= 20);
  assert.ok(tableSize('rect', 4).w > tableSize('square', 4).w);
  assert.equal(tableSize('round', 4).w, tableSize('square', 4).w);
});

test('obrót: co 45 stopni, zawija się, śmieci to 0', () => {
  assert.equal(rotateBy(0, 1), 45);
  assert.equal(rotateBy(315, 1), 0);
  assert.equal(rotateBy(0, -1), 315);
  assert.equal(normRotation('x'), 0);
  assert.equal(normRotation(-90), 270);
  assert.equal(normShape('oval'), 'square');
  assert.equal(normShape('round'), 'round');
});

test('układ: zapisane pozycje zostają, reszta w siatce bez nakładania się na ustawione', () => {
  const tables = [T(1, '1', 4, { pos_x: 50, pos_y: 50 }), ...[2, 3, 4, 5, 6, 7].map((i) => T(i, String(i)))];
  const lay = effectiveLayout(tables);
  assert.deepEqual([lay.get(1).x, lay.get(1).y, lay.get(1).auto], [50, 50, false]);
  for (let i = 2; i <= 7; i++) {
    const p = lay.get(i);
    assert.equal(p.auto, true);
    assert.ok(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100);
    const s = tableSize('square', 4);
    const overlapsFixed = Math.abs(p.x - 50) < s.w && Math.abs(p.y - 50) < s.h;
    assert.equal(overlapsFixed, false, `stolik ${i} nie może leżeć na stoliku 1`);
  }
  const keys = new Set([2, 3, 4, 5, 6, 7].map((i) => `${lay.get(i).x.toFixed(1)}:${lay.get(i).y.toFixed(1)}`));
  assert.equal(keys.size, 6, 'każdy w innym miejscu');
});

test('układ: same stoliki bez pozycji, 20 sztuk — wszystkie w sali i różne', () => {
  const tables = Array.from({ length: 20 }, (_, i) => T(i + 1, String(i + 1), 2 + (i % 5)));
  const lay = effectiveLayout(tables);
  assert.equal(lay.size, 20);
  for (const p of lay.values()) assert.ok(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100);
  assert.equal(new Set([...lay.values()].map((p) => `${p.x.toFixed(1)}:${p.y.toFixed(1)}`)).size, 20);
});

test('układ: stare dane bez nowych kolumn (undefined) traktowane jak brak pozycji', () => {
  const lay = effectiveLayout([{ id: 1, label: '1', seats: 2 }]);
  assert.equal(lay.get(1).auto, true);
  assert.equal(lay.get(1).shape, 'square');
});

test('clampCenter trzyma stolik w sali', () => {
  const c = clampCenter(-5, 130, 'square', 4);
  const s = tableSize('square', 4);
  assert.equal(c.x, s.w / 2);
  assert.equal(c.y, 100 - s.h / 2);
});

test('stan: wolny, zarezerwowany (trwa i w ciągu godziny), spóźnia się, są na miejscu', () => {
  const tables = [T(1, 'wolny'), T(2, 'za-pol-godz'), T(3, 'za-2h'), T(4, 'trwa'), T(5, 'spozniony'), T(6, 'siedza'), T(7, 'z-ulicy'), T(8, 'po-nocy')];
  const rows = [
    R('za-pol-godz', '19:30', '21:30'),
    R('za-2h', '21:00', '23:00'),
    R('trwa', '18:55', '20:55'),                       // 5 min po starcie, jeszcze w czasie oczekiwania
    R('spozniony', '18:30', '20:30'),                  // 30 min po starcie, nikt nic nie kliknął
    R('siedza', '18:30', '20:30', { arrived_at: '2026-12-09T17:40:00Z' }),
    R('z-ulicy', '19:00', '20:00', { source: 'walk_in' }),
    R('po-nocy', '23:00', '01:00'),
  ];
  const st = tableStates(tables, rows, opts);
  const s = (id) => st.get(id).state;
  assert.equal(s(1), 'free');
  assert.equal(s(2), 'reserved');
  assert.equal(s(3), 'free', 'za 2 godziny jeszcze wolny');
  assert.equal(s(4), 'reserved');
  assert.equal(s(5), 'late');
  assert.equal(s(6), 'seated');
  assert.equal(s(7), 'seated');
  assert.equal(s(8), 'free');
  assert.equal(st.get(2).next.start_time, '19:30');
  assert.equal(tableStates(tables, rows, { ...opts, soon: 15 }).get(2).state, 'free', 'próg z ustawień');
  assert.equal(tableStates(tables, rows, { ...opts, soon: 120 }).get(3).state, 'reserved', 'próg z ustawień');
});

test('stan: „nie przyszedł” i anulowane zwalniają stolik; anulowane nie pokazują się w szczegółach', () => {
  const st = tableStates([T(1, 'a'), T(2, 'b')], [
    R('a', '18:30', '20:30', { status: 'no_show' }),
    R('b', '18:30', '20:30', { status: 'cancelled' }),
  ], opts);
  assert.equal(st.get(1).state, 'free');
  assert.equal(st.get(1).rows.length, 1, 'nie przyszedł zostaje w szczegółach (wyszarzony)');
  assert.equal(st.get(2).state, 'free');
  assert.equal(st.get(2).rows.length, 0);
});

test('stan: inny dzień / wybrana godzina — nie ma „spóźnia się”, „przyszli” nadal działa', () => {
  const rows = [R('a', '18:30', '20:30'), R('b', '18:30', '20:30', { arrived_at: 'x' })];
  const st = tableStates([T(1, 'a'), T(2, 'b')], rows, { at: minutesOf('19:00'), live: false, graceMin: 15 });
  assert.equal(st.get(1).state, 'reserved');
  assert.equal(st.get(2).state, 'seated');
});

test('stan: najpoważniejszy stan wygrywa, gdy stolik ma kilka rezerwacji', () => {
  const st = tableStates([T(1, 'a')], [R('a', '19:30', '21:00'), R('a', '17:00', '19:30', { arrived_at: 'x' })], opts);
  assert.equal(st.get(1).state, 'seated');
  assert.equal(st.get(1).rows.length, 2);
  assert.equal(st.get(1).rows[0].start_time, '17:00', 'w szczegółach po godzinie');
});

test('payload do bazy: wszystkie stoliki, liczby zaokrąglone do 0,01', () => {
  const p = layoutPayload(new Map([[3, { x: 12.3456, y: 40, shape: 'round', rotation: 45, auto: true }]]));
  assert.deepEqual(p, [{ id: 3, x: 12.35, y: 40, shape: 'round', rotation: 45, room_scale: 1 }]);
});

test('matchRoom: ta sama sala mimo wielkości liter i spacji, nowa zostaje', () => {
  const tables = [{ room: 'Ogródek' }, { room: null }];
  assert.equal(matchRoom(' ogródek ', tables), 'Ogródek');
  assert.equal(matchRoom('sala  1', tables), 'Sala 1');
  assert.equal(matchRoom('Piętro', tables), 'Piętro');
  assert.equal(matchRoom('', tables), '');
});

test('spóźnienie: przed czasem liczone od rezerwacji, po czasie od teraz', () => {
  assert.deepEqual(etaOptions(840, -20).map((o) => [o.step, o.eta, o.at]), [[10, 10, 850], [15, 15, 855], [30, 30, 870], [45, 45, 885]]);
  assert.deepEqual(etaOptions(840, 49.3).map((o) => [o.step, o.eta, o.at]), [[10, 60, 900], [15, 65, 905], [30, 80, 920], [45, 95, 935]]);
  assert.deepEqual(etaOptions(840, 160).map((o) => o.eta), [170, 175]);       // baza przyjmuje najwyżej 180 minut
});

test('nowy stolik: staje na wolnym miejscu, a na pełnej sali i tak mieści się w sali', () => {
  const hits = (a, b) => {
    const s = tableSize(a.shape, a.seats), z = tableSize(b.shape, b.seats);
    return Math.abs(a.x - b.x) < (s.w + z.w) / 2 && Math.abs(a.y - b.y) < (s.h + z.h) / 2;
  };
  const placed = [];
  for (const [shape, seats] of [['rect', 6], ['round', 2], ['square', 4], ['rect', 8], ['round', 2], ['square', 4], ['round', 2]]) {
    const t = { ...freeSpot(placed, shape, seats), shape, seats, rotation: 0 };
    assert.ok(!placed.some((p) => hits(p, t)), `${shape} nachodzi na inny stolik`);
    placed.push(t);
  }
  for (let i = 0; i < 20; i++) {
    const t = { ...freeSpot(placed, 'rect', 6), shape: 'rect', seats: 6, rotation: 0 };
    assert.deepEqual(clampCenter(t.x, t.y, 'rect', 6), { x: t.x, y: t.y });
    placed.push(t);
  }
});

test('wielkość sali: powiększenie zostawia odstępy i da się cofnąć, za ciasna sala oddaje null', () => {
  const two = [{ id: 1, x: 20, y: 20, shape: 'square', seats: 4, rotation: 0 }, { id: 2, x: 80, y: 80, shape: 'rect', seats: 6, rotation: 0 }];
  const big = resizeRoom(two, 1, 2);
  assert.deepEqual(big.get(1), { x: 10, y: 10 });
  const back = resizeRoom(two.map((t) => ({ ...t, ...big.get(t.id) })), 2, 1);
  assert.deepEqual([back.get(1), back.get(2)], [{ x: 20, y: 20 }, { x: 80, y: 80 }]);
  const tight = resizeRoom(two, 1, 0.75);
  const s = tableSize('rect', 6, 0.75);
  assert.ok(tight.get(2).x + s.w / 2 <= 100 && tight.get(2).y + s.h / 2 <= 100);
  const full = Array.from({ length: 16 }, (_, i) => ({ id: i, x: 12 + (i % 4) * 25, y: 12 + Math.floor(i / 4) * 25, shape: 'square', seats: 4, rotation: 0 }));
  assert.equal(resizeRoom(full, 1, 0.75), null);
});

test('rysunek: tyle krzeseł, ile miejsc, w polu stolika, pierwsze dwa naprzeciwko siebie', () => {
  for (const shape of SHAPES) {
    for (const seats of [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 20]) {
      const { width, chairs, body } = tableDrawing(shape, seats);
      assert.equal(chairs.length, seats, `${shape} ${seats}`);
      for (const c of chairs) {
        const [w, height] = c.turn === 90 || c.turn === 270 ? [c.h, c.w] : [c.w, c.h];
        if (shape !== 'round') assert.ok(c.x - w / 2 >= 0 && c.x + w / 2 <= width && c.y - height / 2 >= 0 && c.y + height / 2 <= 100, `${shape} ${seats}: krzesło w polu`);
        assert.ok(c.w > 4, `${shape} ${seats}: krzesło widać`);
      }
      assert.ok(body.w > 0 && body.h > 0);
      if (seats >= 2 && seats % 2 === 0) assert.ok(Math.abs(chairs[0].y - (100 - chairs[1].y)) < 0.01 && Math.abs(chairs[0].y - chairs[1].y) > 50, `${shape} ${seats}: naprzeciwko`);
    }
  }
});

test('ile miejsc zajmują: dwoje przy czwórce, grupa przy zsuniętych stolikach po kolei', () => {
  const tables = [T(1, 'a', 4), T(2, 'b', 4), T(3, 'c', 2)];
  const r = (ids, party) => ({ table_ids: ids, party_size: party });
  assert.equal(seatsUsed(r([1], 2), tables[0], tables), 2);
  assert.deepEqual([1, 2].map((id) => seatsUsed(r([1, 2], 7), tables[id - 1], tables)), [4, 3]);
  assert.equal(seatsUsed(r([3], 5), tables[2], tables), 2, 'nie więcej niż krzeseł');
});
