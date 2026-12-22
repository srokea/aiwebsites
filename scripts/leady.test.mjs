// node --test scripts/leady.test.mjs - czy scraper dobrze rozpoznaje profile i ocenia (dane zmyślone)
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOT_OWN, applyDecisions, checkState, followers, hours, judge, mentions, nameMatch, phonesIn, places, profileType, profileUrl, sameFirm, score, toCsv } from './leady.mjs';

const firm = { id: 1, fid: '0x1:0x2', nazwa: 'Salon Fryzjerski Złoty Lok Anna Zmyślona', miasto: 'Rozprza', adres: 'Rynek 7, 97-340 Rozprza', telefon: '500100200', opinie: '15', ocena: '4.8', profile: [], zrodlo: 'google' };
const pr = (o) => ({ link: 'https://www.instagram.com/zloty_lok/', typ: 'instagram', zrodlo: 'szukanie', tytul: 'Złoty Lok', opis: '', tekst: '', ...o });
const v = (o, f = firm) => judge(f, pr(o)).wynik;

test('numer telefonu wystarcza, w każdym zapisie', () => {
  for (const n of ['500 100 200', '+48 500-100-200', '48500100200', 'tel.500100200']) assert.equal(v({ tytul: 'X', opis: n }), 'potwierdzony', n);
  assert.deepEqual(phonesIn('NIP 7710001122, 44 123 45 67, konto 12345678901234'), ['441234567']);
});

test('ta sama nazwa w innym mieście, prywatne konto i samo imię nie przechodzą', () => {
  const fb = { link: 'https://www.facebook.com/zlotylok/', typ: 'facebook' };
  assert.equal(v({ ...fb, tytul: 'Salon Fryzjerski Złoty Lok Anna Zmyślona', opis: 'Złoty Lok, Sosnowiec. 446 obserwatorów' }), 'odrzucony');
  assert.equal(v({ ...fb, tytul: 'Anna Zmyślona', opis: 'Anna Zmyślona jest na Facebooku. Dołącz do Facebooka, aby' }), 'odrzucony');
  assert.equal(v({ tytul: 'Salon Beata', opis: 'fryzjer' }, { ...firm, nazwa: 'Salon Fryzjerski Beata' }), 'odrzucony');
  assert.equal(v({ link: 'https://booksy.com/pl-pl/1_zloty-lok_fryzjer_2_bydgoszcz', typ: 'booksy' }), 'odrzucony');
});

test('nazwa i miasto: pewne, gdy nazwa jest pełna, a inny numer zostawia wątpliwość', () => {
  const full = { tytul: 'Salon Fryzjerski Złoty Lok Anna Zmyślona', opis: 'Rozprza' };
  assert.equal(v(full), 'potwierdzony');
  assert.equal(v({ ...full, opis: 'Rozprza 600 000 009' }), 'niepewny');
  assert.equal(v({ tytul: 'Złoty Lok Zmyślona', opis: 'zapraszamy w Rozprzy' }), 'niepewny');
  assert.equal(nameMatch('Salon fryzjerski damski', 'Rozprza', 'cokolwiek'), null);
});

test('miejscowość w odmianie, ale nie podobna miejscowość ani nazwisko', () => {
  for (const [t, m] of [['zapraszamy w Sulejowie', 'Sulejów'], ['Rozprzy', 'Rozprza'], ['w Łodzi', 'Łódź'], ['Piotrkowa Tryb.', 'Piotrków Trybunalski'], ['Opocznie', 'Opoczno']]) assert.ok(mentions(t, m), t);
  for (const t of ['Sulejówek', 'w Sulejówku', 'magda_sulej97']) assert.ok(!mentions(t, 'Sulejów'), t);
});

test('województwo zamienia się w listę miast, zwykłe miasto zostaje', () => {
  assert.ok(places(['łódzkie']).length > 15);
  assert.ok(places(['woj. Śląskie']).includes('Katowice'));
  assert.deepEqual(places(['Rozprza', 'Sulejów']), ['Rozprza', 'Sulejów']);
});

test('linki: profil z posta, śmieci odpadają', () => {
  assert.equal(profileUrl('https://m.facebook.com/salon.x/posts/123?ref=1'), 'https://www.facebook.com/salon.x/');
  assert.equal(profileUrl('https://www.facebook.com/profile.php?id=100&sk=about'), 'https://www.facebook.com/profile.php?id=100');
  assert.equal(profileUrl('https://www.facebook.com/pages/category/Hair-Salon/Salon-X-1234567890123456/'), 'https://www.facebook.com/1234567890123456/');
  assert.deepEqual(['www.orlyfryzjerstwa.pl', 'salon.booksy.com', 'g.page'].map((h) => NOT_OWN.test(h)), [true, true, true]);
  assert.deepEqual(['salonmagda.pl', 'mojemoment.pl', 'orlik-fryzjer.pl'].map((h) => NOT_OWN.test(h)), [false, false, false]);
  for (const u of ['https://www.instagram.com/p/abc/', 'https://www.facebook.com/sharer.php?u=x', 'https://booksy.com/pl-pl/s/fryzjer/1_rozprza', 'nie-link']) assert.equal(profileType(u), null, u);
});

test('liczba obserwujących i godziny', () => {
  assert.deepEqual(['Lok, Rozprza. 1755 obserwatorów', '1,2 tys. obserwatorów', 'Obserwujący: 487, obserwowani: 3', 'Obserwujący: 1 234', 'nic'].map(followers), [1755, 1200, 487, 1234, 0]);
  assert.deepEqual(hours('wtorek, 9:00–17:00 ; środa, 9:00–17:00 ; piątek, 10:00–18:00'), { otwarcie: '09:00', zamkniecie: '17:00' });
  assert.deepEqual(hours('wtorek, Zamknięte'), {});
});

test('ocena 1-6, nigdy 0', () => {
  const ok = (typ, obserwujacy = 0) => ({ typ, link: `https://${typ}.com/x`, wynik: 'potwierdzony', dowody: ['numer'], obserwujacy });
  const s = (o) => score({ ...firm, ...o }).ocena;
  assert.equal(s({ www_stan: 'dziala', profile: [ok('booksy')] }), 6);
  assert.equal(s({ profile: [ok('booksy')] }), 5);
  assert.equal(s({ profile: [ok('instagram', 400)] }), 4);
  assert.equal(s({ opinie: '2', profile: [ok('facebook', 90)] }), 3);
  assert.equal(s({}), 2);
  assert.equal(s({ opinie: '' }), 1);
  assert.equal(s({ profile: [{ ...ok('booksy'), wynik: 'niepewny' }] }), 2); // niepewny profil nie podnosi oceny
});

test('decyzje agenta: znaczek, usunięty profil, odrzucona firma; zmyślony link nie wchodzi', () => {
  const p = (l) => ({ ...pr({ link: l }), wynik: 'niepewny', dowody: ['nazwa'] });
  const a = { ...firm, profile: [p('https://www.instagram.com/a/'), p('https://www.instagram.com/b/')] };
  const { firmy, odrzucone } = applyDecisions([a, { ...firm, id: 2 }], [
    { id: 1, profile: [{ link: 'https://www.instagram.com/a/', decyzja: 'nasz', dlaczego: 'to samo logo' }, { link: 'https://www.instagram.com/b/', decyzja: 'obcy' }, { link: 'brak', decyzja: 'nasz' }], wlasciciel: 'Anna Zmyślona', plec: 'k' },
    { id: 2, odrzuc: 'salon już nie działa' },
  ]);
  assert.deepEqual([firmy.length, firmy[0].profile.length, checkState(firmy[0]), odrzucone[0].powod], [1, 1, 'claude', 'salon już nie działa']);
  const csv = toCsv(firmy);
  assert.match(csv, /500 100 200/);
  assert.match(csv, /to samo logo/);
  assert.match(csv, /,claude,k,/);
  assert.match(csv, /Właściciel: Anna Zmyślona/);
});

test('nowa firma od agenta wchodzi raz i tylko z numerem', () => {
  const n = { nowa: 'Salon Pod Kasztanem', miasto: 'Rozprza', telefon: '600 000 111', link: 'https://www.facebook.com/podkasztanem.test/', obserwujacy: 700 };
  const { firmy } = applyDecisions([firm], [n, n, { ...n, telefon: '' }, { ...n, telefon: firm.telefon }]);
  assert.deepEqual(firmy.map((f) => f.nazwa), [firm.nazwa, 'Salon Pod Kasztanem']);
  assert.equal(score(firmy[1]).ocena, 3);
});

test('powtórki: po numerze, a dwie różne wizytówki bez wspólnego numeru zostają', () => {
  assert.ok(sameFirm(firm, { nazwa: 'Inna', telefon: '+48 500 100 200' }));
  assert.ok(!sameFirm(firm, { ...firm, fid: '0x1:0x3', telefon: '600000000' }));
});
