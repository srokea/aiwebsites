// Testy klienta DSaaS bez przeglądarki: walidacja formularza, reguły akcji w panelu, token wypisu, ton tekstów.
// Uruchom: node --test dsaas/tests/client.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRequest } from '../client/request.js';
import { requestActions } from '../client/panel.js';
import { tokenFromHash } from '../client/unsubscribe.js';
import { RECALL_CONSENT_LABEL, REVIEW_CONSENT_LABEL } from '../client/options.js';

const GOOD = {
  location: 'lok-1', kind: 'przeglad', days: [], timeOfDay: 'dowolna',
  name: 'Anna K.', phone: '600 100 200', email: '', recallConsent: false, reviewConsent: false,
};

test('validateRequest: poprawne dane, telefon znormalizowany, brak e-maila = null', () => {
  const { errors, payload } = validateRequest(GOOD);
  assert.deepEqual(errors, {});
  assert.deepEqual(payload, {
    location: 'lok-1', kind: 'przeglad', days: [], timeOfDay: 'dowolna', name: 'Anna K.', phone: '+48600100200',
    email: null, recallConsent: false, reviewConsent: false,
  });
});

test('validateRequest: brak lokalizacji i rodzaju wizyty', () => {
  const { errors, payload } = validateRequest({ ...GOOD, location: '', kind: '' });
  assert.ok(errors.location && errors.kind);
  assert.equal(payload, null);
  assert.ok(validateRequest({ ...GOOD, kind: 'implanty' }).errors.kind);
  assert.ok(validateRequest({ ...GOOD, kind: '__proto__' }).errors.kind);
  assert.ok(validateRequest(GOOD, ['lok-2']).errors.location);
});

test('validateRequest: zgoda bez e-maila daje błąd przy e-mailu, z e-mailem przechodzi', () => {
  for (const flag of ['recallConsent', 'reviewConsent']) {
    const bad = validateRequest({ ...GOOD, [flag]: true });
    assert.ok(bad.errors.email, flag);
    assert.equal(bad.payload, null);
    const ok = validateRequest({ ...GOOD, [flag]: true, email: ' Anna@Poczta.PL ' });
    assert.deepEqual(ok.errors, {});
    assert.equal(ok.payload.email, 'anna@poczta.pl');
    assert.equal(ok.payload[flag], true);
  }
  assert.ok(validateRequest({ ...GOOD, email: 'to nie adres' }).errors.email);
  // zgoda tylko dla dokładnie true
  assert.equal(validateRequest({ ...GOOD, email: 'a@b.pl', recallConsent: 'true' }).payload.recallConsent, false);
});

test('validateRequest: dni deduplikowane, posortowane, nieprawidłowe odrzucone', () => {
  assert.deepEqual(validateRequest({ ...GOOD, days: [3, 1, 3, '1', 6] }).payload.days, [1, 3, 6]);
  assert.deepEqual(validateRequest({ ...GOOD, days: [0, 7, 1.5, 'pon', 2] }).payload.days, [2]);
  assert.deepEqual(validateRequest({ ...GOOD, days: undefined }).payload.days, []);
});

test('validateRequest: pora domyślnie dowolna, nieznana też', () => {
  assert.equal(validateRequest({ ...GOOD, timeOfDay: undefined }).payload.timeOfDay, 'dowolna');
  assert.equal(validateRequest({ ...GOOD, timeOfDay: 'rano' }).payload.timeOfDay, 'rano');
  assert.equal(validateRequest({ ...GOOD, timeOfDay: 'noc' }).payload.timeOfDay, 'dowolna');
});

test('validateRequest: telefon i imię', () => {
  for (const phone of ['', '123', 'abc', '+48 60']) assert.ok(validateRequest({ ...GOOD, phone }).errors.phone, phone);
  for (const phone of ['+48 600-100-200', '48600100200', '0048600100200']) assert.equal(validateRequest({ ...GOOD, phone }).payload.phone, '+48600100200', phone);
  assert.ok(validateRequest({ ...GOOD, name: '   ' }).errors.name);
  assert.ok(validateRequest({ ...GOOD, name: '​​' }).errors.name);
  assert.ok(validateRequest({ ...GOOD, name: 'a'.repeat(81) }).errors.name);
  assert.equal(validateRequest({ ...GOOD, name: 'a'.repeat(80) }).errors.name, undefined);
  assert.equal(validateRequest({ ...GOOD, name: 'Anna\nK.' }).payload.name, 'Anna K.');
});

const at = (offsetMs, now) => new Date(now + offsetMs).toISOString();
const NOW = Date.parse('2026-12-04T08:00:00Z');
const keys = (r, now = NOW) => requestActions(r, now).map((a) => a.key);
const find = (r, key, now = NOW) => requestActions(r, now).find((a) => a.key === key);

test('requestActions: przejścia z każdego statusu', () => {
  assert.deepEqual(keys({ status: 'nowa' }), ['callback', 'schedule', 'not_scheduled', 'delete']);
  assert.equal(find({ status: 'nowa' }, 'callback').to, 'oddzwoniono');
  assert.equal(find({ status: 'nowa' }, 'not_scheduled').to, 'nieumowiona');
  assert.deepEqual(keys({ status: 'oddzwoniono' }), ['schedule', 'not_scheduled', 'reopen', 'delete']);
  assert.equal(find({ status: 'oddzwoniono' }, 'reopen').to, 'nowa');
  assert.deepEqual(keys({ status: 'umowiona', appointment: { starts_at: at(5 * 3600000, NOW) } }), ['done', 'reschedule', 'not_scheduled', 'delete']);
  assert.deepEqual(keys({ status: 'odbyta' }), ['undo_done', 'delete']);
  assert.equal(find({ status: 'odbyta' }, 'undo_done').to, 'umowiona');
  assert.deepEqual(keys({ status: 'nieumowiona' }), ['schedule', 'reopen', 'delete']);
  assert.equal(find({ status: 'nieumowiona' }, 'reopen').to, 'nowa');
  // nie ma „Umów” dla odbytej ani przejść spoza S3
  assert.equal(find({ status: 'odbyta' }, 'schedule'), undefined);
  assert.equal(find({ status: 'nowa' }, 'done'), undefined);
  assert.deepEqual(keys({ status: 'cokolwiek' }), ['delete']);
});

test('requestActions: „Wyślij potwierdzenie ponownie” tylko dla umówionej z adresem e-mail', () => {
  const appointment = { starts_at: at(5 * 3600000, NOW) };
  assert.deepEqual(keys({ status: 'umowiona', email: 'a@poczta.pl', appointment }), ['done', 'reschedule', 'resend', 'not_scheduled', 'delete']);
  assert.equal(find({ status: 'umowiona', email: 'a@poczta.pl', appointment }, 'resend').type, 'resend');
  assert.equal(find({ status: 'umowiona', email: null, appointment }, 'resend'), undefined);
  for (const status of ['nowa', 'oddzwoniono', 'odbyta', 'nieumowiona']) assert.equal(find({ status, email: 'a@poczta.pl' }, 'resend'), undefined, status);
});

test('requestActions: „Odbyta” odblokowana od godziny przed terminem', () => {
  const r = (offset) => ({ status: 'umowiona', appointment: { starts_at: at(offset, NOW) } });
  assert.equal(find(r(3600000 + 1000), 'done').disabled, true);
  assert.equal(find(r(3600000), 'done').disabled, undefined);
  assert.equal(find(r(-24 * 3600000), 'done').disabled, undefined);
  // brak terminu: bezpiecznie zablokowane
  assert.equal(find({ status: 'umowiona' }, 'done').disabled, true);
  // z upływem czasu odblokowuje się samo
  const later = NOW + 2 * 3600000;
  assert.equal(find(r(3 * 3600000), 'done', later).disabled, undefined);
  // now może być obiektem Date
  assert.equal(requestActions(r(0), new Date(NOW)).find((a) => a.key === 'done').disabled, undefined);
});

test('requestActions: cofnięcie odbytej zablokowane po prośbie o opinię', () => {
  assert.equal(find({ status: 'odbyta', review_sent_at: null }, 'undo_done').disabled, undefined);
  assert.equal(find({ status: 'odbyta', review_sent_at: '2026-12-05T10:00:00Z' }, 'undo_done').disabled, true);
});

test('unsubscribe: token tylko z poprawnego hasha', () => {
  const t = 'ab'.repeat(32);
  assert.equal(tokenFromHash(`#${t}`), t);
  for (const bad of ['', '#', `#${t.toUpperCase()}`, `#${t.slice(1)}`, `#${t}0`, `#${t} `, '#?token=' + t, null, undefined]) {
    assert.equal(tokenFromHash(bad), null, String(bad));
  }
});

// ——— Ton: bezosobowo, bez zwrotów w drugiej osobie ———

const SECOND_PERSON = /(?<![\p{L}\d])(ty|twoj[\p{L}]*|twój|twoja|twoje|wysłałeś|wysłałaś|chcesz|możesz|masz)(?![\p{L}\d])/iu;

/** Wszystkie literały tekstowe z pliku (apostrofy, cudzysłowy, backticki); komentarze pomijamy. */
function stringLiterals(file) {
  const src = readFileSync(new URL(`../client/${file}`, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  return [...src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

test('teksty UI w request.js i unsubscribe.js nie zwracają się per „Ty”', () => {
  for (const file of ['request.js', 'unsubscribe.js']) {
    const literals = stringLiterals(file);
    assert.ok(literals.length > 10, `${file}: za mało literałów, regex nie działa`);
    for (const text of literals) assert.doesNotMatch(text, SECOND_PERSON, `${file}: „${text}”`);
  }
  // etykiety zgód z options.js są pisane od pierwszej osoby („Przypomnijcie mi”), też bez „Ty”
  for (const label of [RECALL_CONSENT_LABEL, REVIEW_CONSENT_LABEL]) assert.doesNotMatch(label, SECOND_PERSON);
});

test('wzorzec drugiej osoby łapie to, co ma łapać', () => {
  for (const bad of ['Czy chcesz termin?', 'Twój numer', 'Wysłałeś formularz', 'Jeśli możesz, zadzwoń', 'Ile masz lat', 'Ty']) assert.match(bad, SECOND_PERSON, bad);
  for (const good of ['Dziękujemy, Anna.', 'Typ wizyty', 'Oddzwonimy na numer', 'Adres został wypisany.']) assert.doesNotMatch(good, SECOND_PERSON, good);
});
