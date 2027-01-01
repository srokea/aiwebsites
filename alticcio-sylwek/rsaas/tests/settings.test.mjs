// Testy walidacji formularzy zakładki „Ustawienia” (rsaas/client/settings-validate.js).
// Baza i tak sprawdza to samo (supabase/tests/settings_0007_test.sql) — tu tylko szybki komunikat przed wysyłką.
// Uruchom: node --test rsaas/tests/settings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInteger, hoursToMinutes, minutesToHoursText, minutesToTime, timeToMinutes, hoursToRows, validateHours,
  validateDurations, validateRules, validateTable, settingsErrorMessage, WEEKDAY_NAMES, toInputTime, closeFromInput,
} from '../client/settings-validate.js';

const GOOD_FORM = {
  maxParty: '8', durations: [90, 120, 150, 180], defaultDuration: 120, leadHours: '1', horizonDays: '60', perPhone: '2',
  cancelHours: '2', graceMin: '15', reminders: true, dailyDigest: true, digestHour: '9', notifyEmail: ' Biuro@Example.com ',
  rulesText: ' Zasady ', translations: { en: 'Rules', de: '', uk: '  ' },
};

test('parseInteger: tylko liczby całkowite', () => {
  assert.equal(parseInteger('8'), 8);
  assert.equal(parseInteger(' 12 '), 12);
  assert.equal(parseInteger(7), 7);
  for (const bad of ['', ' ', '2.5', '2,5', 'abc', '1e3', '--1', null, undefined, {}, '0x10']) assert.equal(parseInteger(bad), null, String(bad));
});

test('hoursToMinutes i minutesToHoursText: pełne i połówki godzin', () => {
  assert.equal(hoursToMinutes('1'), 60);
  assert.equal(hoursToMinutes('1,5'), 90);
  assert.equal(hoursToMinutes('0.75'), 45);
  assert.equal(hoursToMinutes('0'), 0);
  assert.equal(hoursToMinutes('48'), 2880);
  for (const bad of ['', 'x', '-1', '1,555', '1,', null]) assert.equal(hoursToMinutes(bad), null, String(bad));
  assert.equal(minutesToHoursText(120), '2');
  assert.equal(minutesToHoursText(90), '1,5');
  assert.equal(minutesToHoursText(45), '0,75');
  assert.equal(minutesToHoursText(0), '0');
});

test('minutesToTime i timeToMinutes: 24:00 = północ', () => {
  assert.equal(minutesToTime(720), '12:00');
  assert.equal(minutesToTime(1440), '24:00');
  assert.equal(minutesToTime(65), '01:05');
  assert.equal(timeToMinutes('12:00'), 720);
  assert.equal(timeToMinutes('9:30'), 570);
  assert.equal(timeToMinutes('24:00'), 1440);
  for (const bad of ['', '25:00', '24:01', '12:60', 'abc', '1200', null]) assert.equal(timeToMinutes(bad), null, String(bad));
});

test('hoursToRows: brak dnia w bazie = zamknięte, zawsze 7 wierszy z nazwami', () => {
  const rows = hoursToRows([{ weekday: 1, opens_min: 720, closes_min: 1320 }, { weekday: 7, opens_min: 600, closes_min: 1440 }]);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((r) => r.name), WEEKDAY_NAMES);
  assert.equal(rows[0].closed, false);
  assert.equal(rows[0].opens, '12:00');
  assert.equal(rows[1].closed, true);
  assert.equal(rows[6].closes, '24:00');
  assert.equal(hoursToRows(null).every((r) => r.closed), true);
});

test('validateHours: poprawne godziny i dni zamknięte → ładunek dla bazy', () => {
  const rows = hoursToRows([{ weekday: 1, opens_min: 720, closes_min: 1320 }]).map((r) => (r.weekday === 1 ? r : { ...r, closed: true }));
  const res = validateHours(rows);
  assert.equal(res.ok, true);
  assert.equal(res.payload.length, 7);
  assert.deepEqual(res.payload[0], { weekday: 1, opens_min: 720, closes_min: 1320 });
  assert.deepEqual(res.payload[1], { weekday: 2, closed: true });
});

test('validateHours: złe godziny → komunikaty z nazwą dnia', () => {
  const base = () => hoursToRows([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens_min: 720, closes_min: 1320 })));
  let rows = base(); rows[2] = { ...rows[2], opens: '22:00', closes: '12:00' };
  let res = validateHours(rows);
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /^Środa: zamknięcie musi być później/);
  rows = base(); rows[0] = { ...rows[0], opens: '12:00', closes: '12:00' };
  assert.equal(validateHours(rows).ok, false);
  rows = base(); rows[4] = { ...rows[4], opens: '', closes: '22:00' };
  assert.match(validateHours(rows).errors[0], /^Piątek: podaj godzinę/);
  rows = base(); rows[5] = { ...rows[5], opens: '24:00', closes: '24:00' };
  assert.match(validateHours(rows).errors[0], /^Sobota: otwarcie musi być przed 24:00/);
  rows = base(); rows[1] = { ...rows[1], closes: '25:00' };
  assert.equal(validateHours(rows).ok, false);
  assert.equal(validateHours(base().slice(0, 6)).ok, false);
  assert.equal(validateHours(null).ok, false);
  // do północy: 24:00 wolno
  rows = base(); rows[4] = { ...rows[4], closes: '24:00' };
  assert.equal(validateHours(rows).ok, true);
  // dzień zamknięty nie wymaga godzin
  rows = base(); rows[0] = { ...rows[0], closed: true, opens: '', closes: '' };
  assert.equal(validateHours(rows).ok, true);
  // wiele błędów naraz
  rows = base(); rows[0] = { ...rows[0], opens: 'x' }; rows[1] = { ...rows[1], closes: 'y' };
  assert.equal(validateHours(rows).errors.length, 2);
});

test('validateDurations: lista, zakresy, domyślny z listy', () => {
  assert.deepEqual(validateDurations(['120', 60, 90, 90], 90), { ok: true, durations: [60, 90, 120], default: 90 });
  assert.equal(validateDurations([], 90).ok, false);
  assert.equal(validateDurations([30, 45, 60, 75, 90, 105, 120, 135, 150], 90).ok, false);
  assert.equal(validateDurations([20, 90], 90).ok, false);
  assert.equal(validateDurations([90, 500], 90).ok, false);
  assert.equal(validateDurations([100, 120], 120).ok, false);
  assert.match(validateDurations([60, 90], 120).error, /jednym z wybranych/);
  assert.equal(validateDurations([60, 90], '90').ok, true);
});

test('validateRules: poprawny formularz → łatka z minutami, przyciętymi tekstami i małym adresem', () => {
  const res = validateRules(GOOD_FORM);
  assert.equal(res.ok, true);
  assert.deepEqual(res.patch, {
    max_party: 8, durations_min: [90, 120, 150, 180], default_duration_min: 120, min_lead_min: 60, booking_horizon_days: 60,
    max_active_per_phone: 2, guest_cancel_min_before: 120, noshow_grace_min: 15, reminders: true, daily_digest: true,
    digest_hour: 9, notify_email: 'biuro@example.com', rules_text: 'Zasady', rules_translations: { en: 'Rules' },
  });
});

test('validateRules: puste notify_email = usunięcie skrzynki (null)', () => {
  assert.equal(validateRules({ ...GOOD_FORM, notifyEmail: '  ' }).patch.notify_email, null);
});

test('validateRules: każde złe pole daje komunikat przy tym polu', () => {
  const cases = [
    [{ maxParty: '0' }, 'max_party'], [{ maxParty: '51' }, 'max_party'], [{ maxParty: '2,5' }, 'max_party'], [{ maxParty: '' }, 'max_party'],
    [{ leadHours: '49' }, 'min_lead_min'], [{ leadHours: 'x' }, 'min_lead_min'], [{ leadHours: '-1' }, 'min_lead_min'],
    [{ horizonDays: '0' }, 'booking_horizon_days'], [{ horizonDays: '366' }, 'booking_horizon_days'],
    [{ perPhone: '0' }, 'max_active_per_phone'], [{ perPhone: '21' }, 'max_active_per_phone'],
    [{ cancelHours: '100' }, 'guest_cancel_min_before'],
    [{ graceMin: '121' }, 'noshow_grace_min'], [{ graceMin: '-5' }, 'noshow_grace_min'],
    [{ digestHour: '4' }, 'digest_hour'], [{ digestHour: '15' }, 'digest_hour'],
    [{ notifyEmail: 'to nie mail' }, 'notify_email'], [{ notifyEmail: 'a@b' }, 'notify_email'],
    [{ durations: [] }, 'durations_min'], [{ defaultDuration: 100 }, 'durations_min'],
    [{ rulesText: 'a'.repeat(1201) }, 'rules_text'],
    [{ translations: { en: 'a'.repeat(1201) } }, 'rules_en'], [{ translations: { uk: 'я'.repeat(1201) } }, 'rules_uk'],
  ];
  for (const [override, field] of cases) {
    const res = validateRules({ ...GOOD_FORM, ...override });
    assert.equal(res.ok, false, JSON.stringify(override));
    assert.ok(res.errors[field], `${field} dla ${JSON.stringify(override)}`);
    assert.ok(Object.keys(res.errors).length === 1, `tylko jeden błąd dla ${JSON.stringify(override)}`);
  }
});

test('validateRules: tekst z HTML-em przechodzi jako zwykły tekst (panel wstawia go przez textContent)', () => {
  const res = validateRules({ ...GOOD_FORM, rulesText: '<script>alert(1)</script>' });
  assert.equal(res.ok, true);
  assert.equal(res.patch.rules_text, '<script>alert(1)</script>');
});

test('validateTable: nowy stolik i zmiana', () => {
  assert.deepEqual(validateTable({ label: ' okno 2 ', seats: '4', minParty: '2' }), { ok: true, value: { label: 'okno 2', seats: 4, min_party: 2 } });
  assert.deepEqual(validateTable({ label: '5', seats: '4', minParty: '' }).value, { label: '5', seats: 4, min_party: 1 });
  assert.deepEqual(validateTable({ seats: '6', minParty: '3' }, { needLabel: false }).value, { seats: 6, min_party: 3 });
  for (const bad of [
    { label: '', seats: '4', minParty: '1' }, { label: 'x'.repeat(21), seats: '4', minParty: '1' },
    { label: 'a', seats: '0', minParty: '1' }, { label: 'a', seats: '31', minParty: '1' }, { label: 'a', seats: '2,5', minParty: '1' },
    { label: 'a', seats: '4', minParty: '5' }, { label: 'a', seats: '4', minParty: '0' }, { label: 'a', seats: 'x', minParty: '1' },
  ]) {
    assert.equal(validateTable(bad).ok, false, JSON.stringify(bad));
  }
});

test('settingsErrorMessage: komunikat z bazy pokazany w całości, błędy sieci i uprawnień po polsku', () => {
  assert.equal(settingsErrorMessage({ ok: false, error: 'conflicts', message: 'Nie zapisano. 12.12.2026 19:00 (4 os.)' }), 'Nie zapisano. 12.12.2026 19:00 (4 os.)');
  assert.match(settingsErrorMessage({ ok: false, error: 'x' }), /Nie udało się zapisać/);
  assert.match(settingsErrorMessage({ code: '42501', message: 'owner_only' }), /tylko właściciel/);
  assert.match(settingsErrorMessage({ code: '42501', message: 'forbidden' }), /straciło dostęp/);
  assert.match(settingsErrorMessage(new Error('Failed to fetch')), /połączenie/);
  assert.match(settingsErrorMessage(null), /połączenie/);
});

test('pole czasu: północ jako zamknięcie (00:00 ↔ 24:00)', () => {
  assert.equal(toInputTime('24:00'), '00:00');
  assert.equal(toInputTime('22:00'), '22:00');
  assert.equal(closeFromInput('00:00'), '24:00');
  assert.equal(closeFromInput('23:30'), '23:30');
  const rows = hoursToRows([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens_min: 720, closes_min: 1440 })));
  const fromInputs = rows.map((r) => ({ ...r, closes: closeFromInput(toInputTime(r.closes)) }));
  assert.equal(validateHours(fromInputs).payload[0].closes_min, 1440);
});
