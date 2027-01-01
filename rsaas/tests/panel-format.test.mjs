// Napisy i logika panelu bez DOM-u: blokady, zakres dni, wolne godziny przy telefonie, zapis części zasad.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayTitle, formatDayRange } from '../client/format.js';
import { closureOnDay, closureRange } from '../client/closure-format.js';
import { daySlots, freeTables } from '../client/phone-slots.js';
import { validateRulesPart, rulesForm, validateRules } from '../client/settings-validate.js';

const closure = (from_date, from_time, to_date, to_time) => ({ from_date, from_time, to_date, to_time });

test('blokada w jednym dniu: bez „00:00 - do końca dnia”', () => {
  const day = closure('2026-12-24', '00:00', '2026-12-25', '00:00');
  assert.equal(closureOnDay(day, '2026-12-24'), 'cały dzień');
  assert.equal(closureOnDay(closure('2026-12-24', '12:00', '2026-12-24', '16:00'), '2026-12-24'), '12:00-16:00');
  assert.equal(closureOnDay(closure('2026-12-24', '18:00', '2026-12-25', '00:00'), '2026-12-24'), 'od 18:00');
  const long = closure('2026-12-24', '18:00', '2026-12-26', '14:00');
  assert.deepEqual(['2026-12-24', '2026-12-25', '2026-12-26'].map((d) => closureOnDay(long, d)), ['od 18:00', 'cały dzień', 'do 14:00']);
});

test('blokada na liście', () => {
  assert.deepEqual(closureRange(closure('2026-12-24', '00:00', '2026-12-25', '00:00'), '2026-12-01'), { title: 'Czw., 24 grudnia', when: 'cały dzień' });
  assert.equal(closureRange(closure('2027-12-24', '00:00', '2027-12-25', '00:00'), '2026-12-01').title, 'Pt., 24 grudnia 2027');
  assert.equal(closureRange(closure('2026-12-30', '00:00', '2027-01-03', '00:00'), '2026-12-01').title, '30 grudnia 2026 - 2 stycznia 2027');
  assert.deepEqual(closureRange(closure('2026-12-24', '00:00', '2026-12-27', '00:00'), '2026-12-01'), { title: '24-26 grudnia', when: 'całe dni' });
  assert.equal(closureRange(closure('2026-12-24', '12:00', '2026-12-25', '00:00'), '2026-12-01').when, 'od 12:00');
});

test('zakres dni', () => {
  assert.equal(formatDayRange('2026-11-01', '2026-11-30'), '1-30 listopada');
  assert.equal(formatDayRange('2026-11-24', '2026-12-23'), '24 listopada - 23 grudnia');
  assert.equal(formatDayRange('2026-12-30', '2027-01-28'), '30 grudnia 2026 - 28 stycznia 2027');
  assert.equal(formatDayRange('2026-11-05', '2026-11-05'), '5 listopada');
});

const tables = [{ id: 1, label: '1', seats: 2 }, { id: 2, label: '2', seats: 4 }];
const row = (table_label, start_time, end_time, status = 'confirmed') => ({ table_label, start_time, end_time, status });

test('wolne godziny: zajętość, wielkość stolika, styk godzin, statusy', () => {
  const rows = [row('2', '17:00', '19:00'), row('1', '17:00', '19:00', 'cancelled'), row('1', '20:00', '22:00', 'no_show')];
  const at = (start, party) => freeTables(tables, rows, { start, duration: 120, party }).map((t) => t.label);
  assert.deepEqual(at(17 * 60, 2), ['1']);
  assert.deepEqual(at(17 * 60, 3), []);
  assert.deepEqual(at(19 * 60, 3), ['2']);          // zaczyna się równo z końcem poprzedniej
  assert.deepEqual(at(15 * 60, 4), ['2']);          // kończy się równo z początkiem następnej
  assert.deepEqual(at(20 * 60, 2), ['1', '2']);
  const slots = daySlots(tables, rows, { opens_min: 960, closes_min: 1320 }, { duration: 120, party: 4 });
  assert.equal(slots[0].time, '16:00');
  assert.equal(slots.at(-1).time, '20:00');         // ostatnia taka, żeby zdążyć przed zamknięciem
  assert.deepEqual(slots.filter((s) => s.free).map((s) => s.time), ['19:00', '19:30', '20:00']);
  assert.equal(daySlots(tables, rows, { opens_min: 960, closes_min: 1320 }, { duration: 120, party: 4, notBefore: 1150 })[0].time, '19:30');
  assert.deepEqual(daySlots(tables, rows, null, { duration: 120, party: 2 }), []);
});

test('rezerwacja po północy blokuje do końca wieczoru', () => {
  assert.deepEqual(freeTables(tables, [row('2', '22:30', '00:30')], { start: 23 * 60, duration: 60, party: 4 }), []);
});

test('nagłówek dnia: dzień tygodnia osobno, rok tylko inny niż bieżący', () => {
  assert.deepEqual(dayTitle('2027-01-01', '2027-03-01'), { weekday: 'Piątek', day: '1 stycznia' });
  assert.deepEqual(dayTitle('2026-12-31', '2027-01-01'), { weekday: 'Czwartek', day: '31 grudnia 2026' });
});

const state = {
  restaurant: { notify_email: 'a@example.com' },
  settings: {
    max_party: 8, durations_min: [90, 120], default_duration_min: 120, min_lead_min: 60, booking_horizon_days: 60, max_active_per_phone: 2,
    guest_cancel_min_before: 120, noshow_grace_min: 15, reminders: true, daily_digest: true, digest_hour: 9, rules_text: 'Zasady', rules_translations: { en: 'Rules' },
  },
};

test('zasady: niezmieniony formularz oddaje to samo, co w bazie', () => {
  const { ok, patch } = validateRules(rulesForm(state));
  assert.equal(ok, true);
  assert.deepEqual(patch, { ...state.settings, notify_email: 'a@example.com' });
});

test('zasady: zapis grupy wysyła tylko jej pola i nie blokuje go cudzy błąd', () => {
  const v12 = { ...state, settings: { ...state.settings, soon_min: 90 } };
  assert.equal(validateRules(rulesForm(v12)).patch.soon_min, 90);
  assert.deepEqual(validateRulesPart(v12, { soonMin: '60' }, ['soon_min']), { ok: true, patch: { soon_min: 60 } });
  assert.equal(validateRulesPart(v12, { soonMin: '5' }, ['soon_min']).ok, false);
  const keys = ['guest_cancel_min_before', 'noshow_grace_min'];
  assert.deepEqual(validateRulesPart(state, { cancelHours: '3', graceMin: '20' }, keys), { ok: true, patch: { guest_cancel_min_before: 180, noshow_grace_min: 20 } });
  const broken = { ...state, settings: { ...state.settings, digest_hour: 3 } };
  assert.equal(validateRulesPart(broken, { graceMin: '20' }, keys).ok, true);
  assert.deepEqual(Object.keys(validateRulesPart(state, { graceMin: '999' }, keys).errors), ['noshow_grace_min']);
});
