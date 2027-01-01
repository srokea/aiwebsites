// Daty jako napisy „RRRR-MM-DD” liczone w czasie Warszawy, niezależnie od strefy urządzenia.
// Obiekty Date tworzymy w UTC wyłącznie do arytmetyki kalendarzowej.
// Formatowanie dla gościa w czterech językach: pl (domyślny), en, de, uk.

export const TIMEZONE = 'Europe/Warsaw';
export const LANGS = ['pl', 'en', 'de', 'uk'];
const LOCALES = { pl: 'pl-PL', en: 'en-GB', de: 'de-DE', uk: 'uk-UA' };

/** Cokolwiek → 'pl' | 'en' | 'de' | 'uk'. */
export const pickLang = (lang) => (LANGS.includes(lang) ? lang : 'pl');

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Dzisiejsza data w Warszawie. */
export const todayInWarsaw = (now = new Date()) => ymd.format(now);

export function parseDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso, days) {
  const d = parseDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

/** ISO: 1 = poniedziałek … 7 = niedziela. */
export function isoWeekday(iso) {
  return ((parseDate(iso).getUTCDay() + 6) % 7) + 1;
}

const cache = new Map();
function fmt(lang, kind) {
  const key = `${lang}:${kind}`;
  if (!cache.has(key)) {
    const opts = {
      short: { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' },
      long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' },
      month: { month: 'long', year: 'numeric', timeZone: 'UTC' },
    }[kind];
    cache.set(key, new Intl.DateTimeFormat(LOCALES[pickLang(lang)], opts));
  }
  return cache.get(key);
}

/** „śr., 16 września” · „Wed 16 September” · „Mi., 16. September” */
export const formatShortDate = (iso, lang = 'pl') => fmt(lang, 'short').format(parseDate(iso));
/** „środa, 16 września 2026” */
export const formatLongDate = (iso, lang = 'pl') => fmt(lang, 'long').format(parseDate(iso));
const dayMonth = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** Spóźnienie w panelu: „spóźnia się 32 min”. */
export const lateText = (min) => `spóźnia się ${Math.floor(min)} min`;
/** Nagłówek dnia w panelu: { weekday: 'Piątek', day: '1 stycznia' }. Rok tylko wtedy, gdy jest inny niż teraz. */
export function dayTitle(iso, today = todayInWarsaw()) {
  const weekday = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', timeZone: 'UTC' }).format(parseDate(iso));
  const year = iso.slice(0, 4) === today.slice(0, 4) ? '' : ` ${iso.slice(0, 4)}`;
  return { weekday: weekday[0].toUpperCase() + weekday.slice(1), day: `${dayMonth.format(parseDate(iso))}${year}` };
}
/** Zakres dni w panelu (pl): „1-30 listopada” · „24 listopada - 23 grudnia” · „30 grudnia 2026 - 2 stycznia 2027” */
export function formatDayRange(from, to) {
  const a = dayMonth.format(parseDate(from));
  const b = dayMonth.format(parseDate(to));
  if (from === to) return a;
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${a} ${from.slice(0, 4)} - ${b} ${to.slice(0, 4)}`;
  return from.slice(0, 7) === to.slice(0, 7) ? `${parseDate(from).getUTCDate()}-${b}` : `${a} - ${b}`;
}
/** „wrzesień 2026” */
export const formatMonth = (year, month, lang = 'pl') => fmt(lang, 'month').format(new Date(Date.UTC(year, month, 1)));

/** pl: 1 osoba · 2–4 osoby · 5 osób · 12–14 osób · 22 osoby; en: 1 person / 2 people; de: 1 Person / 2 Personen;
 *  uk: 1 особа · 2–4 особи · 5 осіб · 11–14 осіб · 21 особа · 22 особи */
export function formatPeople(n, lang = 'pl') {
  if (lang === 'en') return n === 1 ? '1 person' : `${n} people`;
  if (lang === 'de') return n === 1 ? '1 Person' : `${n} Personen`;
  const lastTwo = n % 100;
  const last = n % 10;
  const teen = lastTwo >= 12 && lastTwo <= 14;
  if (lang === 'uk') {
    if (last === 1 && lastTwo !== 11) return `${n} особа`;
    if (last >= 2 && last <= 4 && !teen) return `${n} особи`;
    return `${n} осіб`;
  }
  if (n === 1) return '1 osoba';
  if (last >= 2 && last <= 4 && !teen) return `${n} osoby`;
  return `${n} osób`;
}

/** 1 rezerwacja · 2-4 rezerwacje · 5 rezerwacji · 12-14 rezerwacji · 22 rezerwacje (panel, tylko pl) */
export function formatReservations(n) {
  if (n === 1) return '1 rezerwacja';
  const last = n % 10;
  const lastTwo = n % 100;
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'rezerwacje' : 'rezerwacji'}`;
}

const momentFmt = new Intl.DateTimeFormat('pl-PL', { timeZone: TIMEZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Chwila z bazy po polsku: „12 lis, 14:05” */
export const formatMoment = (ts) => momentFmt.format(new Date(ts));

const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Teraz w Warszawie jako minuty od północy. */
export function nowMinutes(now = new Date()) {
  const [hh, mm] = clockFmt.format(now).split(':').map(Number);
  return hh * 60 + mm;
}

/** 90 → „1,5 godz.” · „1.5 h” · „1,5 Std.” · „1,5 год.” */
export function formatDuration(minutes, lang = 'pl') {
  const h = minutes / 60;
  const num = String(h);
  if (lang === 'en') return `${num} h`;
  const comma = num.replace('.', ',');
  if (lang === 'de') return `${comma} Std.`;
  if (lang === 'uk') return `${comma} год.`;
  return `${comma} godz.`;
}

/** Nagłówki kolumn kalendarza (od poniedziałku). */
export const WEEKDAYS = {
  pl: ['Po', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Ni'],
  en: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  de: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
  uk: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
};
