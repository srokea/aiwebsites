// Panel próbny: ten sam zestaw metod co prawdziwy i operacje, które naprawdę zmieniają stan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDemoApi } from '../client/demo-api.js';
import { rowState } from '../client/agenda.js';

const DAY = '2027-01-13';     // środa, zima: Warszawa = UTC+1
const at = (time, day = DAY) => Date.parse(`${day}T${time}:00+01:00`);
const make = (time = '18:10', opts = {}) => createDemoApi({ now: () => at(time), ...opts });
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
const tick = () => new Promise((r) => setTimeout(r, 5));
const find = async (api, id, day = DAY) => (await api.dayReservations(day)).find((r) => r.id === id);
let seq = 0;
const book = (api, extra = {}) => api.createReservation({
  requestId: `req-${++seq}`, source: 'phone', date: '2027-01-20', time: '14:00', party: 2, duration: 90, name: 'Test T.', phone: '+48999555000', tableIds: [], ...extra,
});

test('te same metody co panel-api.js (plus reset)', () => {
  const src = readFileSync(new URL('../client/panel-api.js', import.meta.url), 'utf8');
  const block = src.slice(src.lastIndexOf('\n  return {'));
  const real = [...block.matchAll(/^ {4}(?:async )?([a-zA-Z]\w*)\s*[(:]/gm)].map((m) => m[1]).sort();
  assert.ok(real.length > 40);
  assert.deepEqual(Object.keys(make()).filter((k) => k !== 'reset').sort(), real);
});

test('dane startowe: bez nakładania o każdej porze, kilka różnych dni', async () => {
  for (const day of [DAY, '2027-01-15', '2027-01-16', '2027-01-17', '2027-02-01']) {
    for (const time of ['09:00', '13:00', '18:10', '23:30']) {
      const api = createDemoApi({ now: () => at(time, day) });
      for (let d = 0; d < 9; d++) {
        const date = new Date(Date.parse(day) + d * 864e5).toISOString().slice(0, 10);
        const all = await api.dayReservations(date);
        const rows = all.filter((r) => r.status === 'confirmed');
        for (const a of rows) {
          for (const b of rows) {
            if (a === b || !a.table_ids.some((t) => b.table_ids.includes(t))) continue;
            assert.ok(a.ends_at <= b.starts_at || b.ends_at <= a.starts_at, `${date} ${time}: stolik ${a.table_label} ${a.start_time}-${a.end_time} i ${b.start_time}-${b.end_time}`);
          }
        }
        assert.ok(all.length >= 3 && all.length <= 24, `${date}: ${all.length} rezerwacji`);      // zwykły dzień, a nie tłok
      }
    }
  }
});

test('o 18:10 jest co robić', async () => {
  const api = make();
  const rows = await api.dayReservations(DAY);
  const now = at('18:10');
  const live = rows.filter((r) => r.status === 'confirmed' && !r.left_at);
  const states = live.map((r) => rowState(r, { now, graceMin: 15 }));
  const count = (state) => states.filter((x) => x === state).length;
  assert.ok(count('late') >= 1, 'powinni już być');
  assert.ok(count('seated') >= 3, 'siedzą');
  assert.ok(live.filter((r) => Date.parse(r.starts_at) > now && Date.parse(r.starts_at) <= now + 3600000).length >= 1, 'zaraz przyjdą');
  assert.ok(live.some((r) => r.source === 'walk_in' && r.party_size === 2 && ['5', '8', '12'].includes(r.table_label)), 'dwie osoby przy stoliku na cztery');
  assert.ok(rows.some((r) => r.status === 'cancelled'), 'odwołana');
  assert.equal(rows.filter((r) => r.status === 'no_show').length, 1);
  assert.ok(rows.some((r) => r.table_ids.length === 2), 'zsunięte stoliki');
  assert.equal((await api.waitlist(DAY)).length, 0);
  assert.equal((await api.inquiries()).length, 2);
  assert.equal((await api.closures()).length, 1);
  const config = await api.config();
  assert.equal(config.version, 13);
  assert.equal(config.role, 'owner');
  assert.equal(config.tables.length, 13);
  assert.ok((await api.getSession()) && (await api.isStaff()));
  assert.deepEqual(await api.pushConfig(), { enabled: true, demo: true });
  assert.deepEqual(await make().dayReservations(DAY), rows, 'ten sam dzień, te same dane');
});

test('tworzenie: dobór stolika, łączone, z ulicy, konflikt', async () => {
  const api = make();
  let hits = 0;
  api.onReservationsChange(() => hits++, () => {});
  const free = await book(api, { date: '2027-01-30' });
  assert.equal(free.ok, true);
  assert.equal(free.reservation.table_label, '1');                   // najmniejszy wolny
  await tick();
  assert.equal(hits, 1);
  assert.ok(await find(api, free.reservation.id, '2027-01-30'));
  assert.deepEqual(await book(api, { date: '2027-01-30', tableIds: [1] }), { ok: false, error: 'table_taken' });
  assert.equal((await book(api, { date: '2027-01-30', party: 9 })).error, 'no_table');
  assert.equal((await book(api, { date: '2027-01-30', party: 10, tableIds: [5, 6, 7] })).reservation.table_label, '5 + 6 + 7');
  const walk = await api.createReservation({ requestId: 'w1', source: 'walk_in', party: 2, duration: 45, tableIds: [] });
  assert.equal(walk.reservation.guest_name, 'Gość z ulicy');
  assert.equal((await api.sendConfirmation('x')).email, 'sent');
  assert.equal((await api.sendNotice('x')).email, 'sent');
});

test('zmiana, przesadzenie, anulowanie, przywrócenie', async () => {
  const api = make();
  const day = '2027-01-30';
  const { reservation: x } = await book(api, { email: 'a@example.com' });
  let r = await find(api, x.id, '2027-01-20');
  const seen = () => ({ start: r.starts_at, end: r.ends_at, party: r.party_size });
  const changed = await api.updateReservation(r.id, { date: day, time: '15:00', party: 3, duration: 120, tableIds: null, notify: true, seen: seen() });
  assert.equal(changed.ok, true);
  assert.ok(changed.notice_token);
  assert.equal((await api.updateReservation(r.id, { date: day, time: '15:00', party: 3, duration: 120, seen: seen() })).error, 'stale');
  r = await find(api, r.id, day);
  assert.equal(r.start_time, '15:00');
  assert.equal((await api.updateReservation(r.id, { date: day, time: '15:00', party: 3, duration: 120, tableIds: [13], seen: seen() })).table_label, '13');
  assert.equal((await find(api, r.id, day)).moved_from, changed.table_label);
  await api.updateReservation(r.id, { date: day, time: '15:00', party: 3, duration: 120, tableIds: r.table_ids, seen: seen() });
  assert.equal((await find(api, r.id, day)).moved_from, null, 'powrót na poprzedni stolik nie zostawia śladu');
  assert.equal((await api.updateReservation(r.id, { date: day, time: '15:00', party: 3, duration: 120, tableIds: [13], seen: seen() })).ok, true);

  assert.equal((await api.cancelWithNotice(r.id, false)).ok, true);
  assert.equal((await find(api, r.id, day)).status, 'cancelled');
  assert.equal((await api.restore(r.id)).ok, true);
  assert.equal((await find(api, r.id, day)).status, 'confirmed');
  assert.equal((await api.cancel(r.id)).ok, true);
  assert.equal((await book(api, { date: day, time: '15:00', party: 6, tableIds: [13] })).ok, true);
  assert.equal((await api.restore(r.id)).error, 'table_taken');
});

test('przyszli, wyszli, nie przyszli, przedłużenie, spóźnienie', async () => {
  const api = make();
  const day = { date: DAY, duration: 90 };
  // własny stolik, żeby nic z danych startowych nie przeszkadzało
  await api.addTable({ label: 'T', seats: 2 });
  const mine = { ...day, tableIds: [14] };
  const a = (await book(api, { ...mine, time: '17:30' })).reservation;
  assert.equal((await api.markArrived(a.id, true)).ok, true);
  assert.ok((await find(api, a.id)).arrived_at);
  assert.equal((await api.markNoShow(a.id)).error, 'arrived');
  await api.markArrived(a.id, false);
  assert.equal((await find(api, a.id)).arrived_at, null);

  assert.equal((await api.markNoShow(a.id)).ok, true);
  assert.equal((await find(api, a.id)).status, 'no_show');
  assert.equal((await api.undoNoShow(a.id)).ok, true);
  assert.equal((await find(api, a.id)).status, 'confirmed');

  const b = (await book(api, { ...mine, time: '19:15' })).reservation;
  assert.deepEqual(await api.extend(a.id, 30), { ok: false, error: 'table_taken', next_time: '19:15' });
  assert.deepEqual(await api.extend(a.id, 15), { ok: true, end_time: '19:15' });

  await api.markArrived(a.id, true);
  assert.equal((await api.markLeft(a.id, true)).ok, true);
  assert.equal((await find(api, a.id)).end_time, '18:10');
  assert.equal((await api.markLeft(a.id, false)).ok, true);
  assert.equal((await find(api, a.id)).end_time, '19:15');

  assert.equal((await api.setEta(b.id, 30)).ok, true);
  assert.equal((await find(api, b.id)).eta_min, 30);
  await api.setEta(b.id, null);
  assert.equal((await find(api, b.id)).eta_min, null);
});

test('oczekujący, blokady, ustawienia, godziny, stoliki, układ sali', async () => {
  const api = make();
  let waits = 0;
  api.onWaitlistChange(() => waits++);
  const w = await api.waitlistAdd({ date: DAY, time: '20:00', party: 3, name: 'Czeka C.' });
  assert.equal((await api.waitlist(DAY)).length, 1);
  assert.equal((await api.waitlistRemove(w.id)).ok, true);
  assert.equal((await api.waitlist(DAY)).length, 0);
  await tick();
  assert.equal(waits, 2);

  const c = await api.createClosure({ from: DAY, start: '19:00', end: '21:00', reason: 'awaria' });
  assert.ok(c.ok && c.affected.length > 0);
  assert.equal((await api.closures(DAY))[0].from_time, '19:00');
  await api.deleteClosure(c.closure.id);
  assert.equal((await api.closures(DAY)).length, 0);
  assert.equal((await api.createClosure({ from: '2027-01-01' })).error, 'in_past');

  assert.equal((await api.updateSettings({ noshow_grace_min: 20 })).settings.noshow_grace_min, 20);
  assert.equal((await api.config()).settings.noshow_grace_min, 20);
  const week = (opens) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens_min: opens, closes_min: 1440 }));
  assert.equal((await api.setOpeningHours(week(660))).ok, true);
  assert.equal((await api.openingHours())[0].opens_min, 660);
  assert.equal((await api.setOpeningHours(week(1200))).error, 'conflicts');

  const added = await api.addTable({ label: '14', seats: 4, room: 'Ogródek' });
  assert.equal(added.tables.length, 14);
  assert.equal((await api.addTable({ label: '14', seats: 4 })).error, 'label_taken');
  assert.equal((await api.updateTable(14, { active: false })).ok, true);
  assert.equal((await api.config()).tables.length, 13);
  assert.equal((await api.updateTable(10, { active: false })).error, 'conflicts');
  await api.setTableLayout([{ id: 1, x: 30, y: 30, shape: 'rect', rotation: 45, room_scale: 1.5 }]);
  assert.equal((await api.config()).tables[0].room_scale, 1.5);
  assert.equal((await api.config()).tables[0].rotation, 45);
});

test('zapytania, goście, statystyki', async () => {
  const api = make();
  const [q] = await api.inquiries();
  await api.setInquiryStatus(q.id, 'handled');
  assert.equal((await api.inquiries()).find((x) => x.id === q.id).status, 'handled');

  const before = (await api.stats('2027-01-30', '2027-01-30')).channels.length;
  await book(api, { date: '2027-01-30' });
  const stats = await api.stats('2027-01-30', '2027-01-30');
  assert.ok(before === 0 && stats.channels[0].source === 'phone' && stats.channels[0].bookings === 1);
  assert.ok((await api.stats('2026-12-15', DAY)).channels.length >= 5);

  const [g] = await api.guests('+48999555000');
  assert.equal(g.name, 'Test T.');
  await api.updateGuestNote(g.id, 'przy oknie');
  const card = await api.guest(g.id);
  assert.equal(card.guest.note, 'przy oknie');
  assert.equal(card.history.length, 1);
  assert.equal((await api.deleteGuest(g.id)).ok, true);
  assert.equal((await api.guest(g.id)).error, 'not_found');
});

test('zapis w storage: przeżywa odświeżenie, z innego dnia jest odrzucany, reset wraca do początku', async () => {
  const storage = memory();
  const api = make('18:10', { storage });
  const { reservation } = await book(api);
  const again = make('18:25', { storage });
  assert.ok(await find(again, reservation.id, '2027-01-20'));
  const nextDay = createDemoApi({ now: () => at('18:10', '2027-01-14'), storage });
  assert.equal(await find(nextDay, reservation.id, '2027-01-20'), undefined);
  again.reset();
  assert.equal(await find(again, reservation.id, '2027-01-20'), undefined);
  assert.equal(await find(make('18:10', { storage }), reservation.id, '2027-01-20'), undefined);
});
