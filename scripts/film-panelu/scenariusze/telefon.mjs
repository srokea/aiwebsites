// Odcinek „Telefon dzwoni”: rezerwacja telefoniczna. Jeden odcinek = jeden taki plik; czyta go render.mjs.
//
//   lektor   zdanie czytane przez lektora (słownie: „dwudziesta”); długość kroku = zdanie + 0,35 s
//   napis    napis pod oknem panelu; *słowa w gwiazdkach* = żółta plakietka
//   tytul    karta tytułowa (\n = nowy wiersz), pierwszy krok; potem okno panelu wjeżdża od dołu
//   numer    numer kroku w rogu (np. '2/5'); zostaje do następnej zmiany
//   kadr     'calosc' albo lista elementów, na które zbliżamy; brak = bez zmiany
//   potem    drugi kadr: po kliknięciu kamera jedzie od razu na te elementy
//   maxZoom (domyślnie 2.1), przewin (px), cel (kursor i ramka), klik, pisz (tekst), zaznacz (najpierw zaznacz starą wartość),
//   dzwonek, bezKursora (sama ramka), ukryjKursor
// Element: { s: 'selektor CSS', t: 'fragment tekstu', w: 'selektor w środku' }.

const f = '.pn-inline';
const nowaTel = { s: '.pn-add button', t: 'Rezerwacja telefoniczna' };
const pole = (nazwa) => ({ s: `${f} label.pn-field`, t: nazwa });
const wejscie = (nazwa) => ({ ...pole(nazwa), w: 'input' });
const godziny = { s: `${f} .pn-slots` };
const g2000 = { s: `${f} .pn-slot`, t: '20:00' };
const stolik = (id) => ({ s: `.pn-side .pn-picker [data-id="${id}"]` });
const plan = { s: '.pn-side .pn-picker' };
const zapisz = { s: `${f} button[type="submit"]` };
const toast = { s: '.pn-toast p' };
const marta = { s: '.pn-tt-block', t: 'Marta' };

export default [
  { tytul: 'Telefon dzwoni.\nCo *klikasz?*', lektor: 'Telefon dzwoni. Co klikasz?' },

  { numer: '1/5', napis: 'Gość chce *stolik*.', lektor: 'Gość dzwoni i chce zarezerwować stolik.', kadr: 'calosc' },
  { napis: 'Kliknij *rezerwację* telefoniczną.', lektor: 'Kliknij czerwony przycisk: rezerwacja telefoniczna.', kadr: [nowaTel], cel: nowaTel, klik: true, potem: [{ s: `${f} .pn-modal-head` }, pole('Dzień'), pole('Liczba osób'), godziny] },

  { numer: '2/5', napis: 'Zapytaj, *ile osób* przyjdzie.', lektor: 'Zapytaj, ile osób przyjdzie, i wpisz tę liczbę.', kadr: [pole('Dzień'), pole('Liczba osób'), pole('Godzina')], cel: wejscie('Liczba osób'), klik: true, zaznacz: true, pisz: '4' },

  { numer: '3/5', napis: 'Przekreślone godziny są *zajęte*.', lektor: 'Przekreślone godziny są już zajęte.', kadr: [godziny, { s: `${f} .pn-slot-note` }], cel: godziny, bezKursora: true },
  { napis: 'Kliknij *wolną* godzinę.', lektor: 'Kliknij wolną godzinę, na przykład dwudziestą.', kadr: [godziny], maxZoom: 1.8, cel: g2000, klik: true },

  { numer: '4/5', napis: 'Stolik wybierasz na *planie*.', lektor: 'Teraz stolik. Wybierasz go na planie sali, po lewej.', kadr: [plan] },
  { napis: 'Przerywana ramka: stolik *za mały*.', lektor: 'Przerywana ramka znaczy, że stolik jest za mały.', kadr: [stolik(1), stolik(6), stolik(8)], cel: stolik(2), bezKursora: true },
  { napis: 'Kliknij *zielony* stolik.', lektor: 'Wybierz zielony. Tutaj siódemkę.', kadr: [stolik(7), stolik(8)], maxZoom: 2, cel: stolik(7), klik: true },
  { napis: 'Sprawdź: *stolik 7*, cztery miejsca.', lektor: 'Sprawdź: stolik numer siedem, cztery miejsca.', przewin: 300, kadr: [{ s: `${f} .pn-tablepick` }], maxZoom: 1.6, cel: { s: `${f} .pn-tablepick` }, bezKursora: true },

  { numer: '5/5', napis: 'Wpisz *telefon* gościa.', lektor: 'Teraz wpisz numer telefonu gościa.', kadr: [pole('Telefon'), pole('Imię')], cel: wejscie('Telefon'), klik: true, pisz: '600 200 300' },
  { napis: 'I jego *imię*.', lektor: 'I jego imię.', kadr: [wejscie('Imię')], maxZoom: 2.1, cel: wejscie('Imię'), klik: true, pisz: 'Marta' },
  { napis: 'Kliknij Zapisz *rezerwację*.', lektor: 'Teraz kliknij, zapisz rezerwację.', kadr: 'calosc', cel: zapisz, klik: true },

  { napis: 'Gotowe! Rezerwacja *zapisana*.', lektor: 'Gotowe! Rezerwacja jest zapisana.', kadr: [toast], maxZoom: 1.8, cel: toast, ukryjKursor: true, dzwonek: true },
  { napis: 'Widać ją przy *stoliku 7*.', lektor: 'Nową rezerwację widzisz przy stoliku numer siedem.', kadr: [{ s: '.pn-tt-head', t: '74 os' }, marta], maxZoom: 1.9, cel: marta, ukryjKursor: true },
  { napis: 'Powtórz gościowi *godzinę*.', lektor: 'Na koniec powtórz gościowi godzinę i liczbę osób.', kadr: 'calosc', ukryjKursor: true },
];
