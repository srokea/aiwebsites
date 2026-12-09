// DSaaS. Stałe wspólne dla formularza, panelu, serwera i testów. Bez importów.
// Kody muszą się zgadzać z checkami w supabase/migrations/0001_init.sql (pilnuje tego contract.test.mjs).
// Zmiana treści zgód = podbicie CONSENT_VERSION (serwer sam wpisuje wersję, nigdy przeglądarka).

export const CONSENT_VERSION = '2026-11-v1';

// Komunikat, gdy formularz w przeglądarce ma starą wersję zgód (serwer: 409 consent_version).
export const CONSENT_VERSION_MESSAGE = 'Formularz się zmienił — odśwież stronę i wyślij jeszcze raz.';

export const VISIT_KINDS = Object.freeze({
  przeglad: 'Przegląd / konsultacja',
  higienizacja: 'Higienizacja',
  leczenie: 'Leczenie',
  ortodoncja: 'Ortodoncja',
  protetyka_implanty: 'Protetyka / implanty',
  dziecko: 'Wizyta dziecka',
});

export const DAYS = Object.freeze({ 1: 'pon.', 2: 'wt.', 3: 'śr.', 4: 'czw.', 5: 'pt.', 6: 'sob.' });

export const TIMES_OF_DAY = Object.freeze({
  rano: 'Rano (do 12:00)',
  popoludnie: 'Po południu',
  dowolna: 'Obojętnie',
});

export const RECALL_CONSENT_LABEL = 'Zgoda na przypomnienie e-mailem o kolejnym przeglądzie. Rezygnacja możliwa w każdej chwili.';
export const REVIEW_CONSENT_LABEL = 'Zgoda na jednorazową prośbę e-mailem o opinię w Google po wizycie.';

export const STATUS_LABELS = Object.freeze({
  nowa: 'Nowa',
  oddzwoniono: 'Oddzwoniono',
  umowiona: 'Umówiona',
  odbyta: 'Odbyta',
  nieumowiona: 'Nie umówiono',
});

export const KIND_CODES = Object.freeze(Object.keys(VISIT_KINDS));
export const TIME_CODES = Object.freeze(Object.keys(TIMES_OF_DAY));

/** Etykieta rodzaju wizyty; nieznany kod → pusty napis (nie wyświetlamy cudzych napisów). */
export function kindLabel(code) {
  return typeof code === 'string' && Object.hasOwn(VISIT_KINDS, code) ? VISIT_KINDS[code] : '';
}
