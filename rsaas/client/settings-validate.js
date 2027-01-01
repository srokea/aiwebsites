// Walidacja formularzy zakładki „Ustawienia” (panel, tylko po polsku). Czyste funkcje, bez DOM-u:
// testy w rsaas/tests/settings.test.mjs. To tylko wygoda (szybki komunikat przed wysyłką) —
// ostatnie słowo ma baza (migracja 0007), która sprawdza te same zakresy i odmawia zapisu.
import { normalizeEmail } from './email.js';

export const WEEKDAY_NAMES = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];

// Zakresy: te same co w migracji 0007 (staff_update_settings, staff_add_table).
export const LIMITS = {
  maxParty: [1, 50],
  horizonDays: [1, 365],
  perPhone: [1, 20],
  leadMin: [0, 2880],
  cancelMin: [0, 2880],
  graceMin: [0, 120],
  soonMin: [15, 240],
  digestHour: [5, 14],
  durationMin: [30, 480],
  durationsCount: [1, 8],
  rulesChars: 1200,
  tableSeats: [1, 30],
  tableLabelChars: 20,
};

/** Czasy przy stoliku, które pokazujemy zawsze (+ te, które restauracja już ma). */
export const COMMON_DURATIONS = [60, 90, 120, 150, 180, 240];

/** Liczba z pola formularza: tylko całkowita (przecinek jak kropka). Puste albo złe → null. */
export function parseInteger(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim().replace(',', '.');
  if (!/^-?\d+$/.test(text)) return null;
  return Number(text);
}

/** Godziny (np. „1,5”) → minuty. Tylko wielokrotności minuty; puste albo złe → null. */
export function hoursToMinutes(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const minutes = Math.round(Number(text) * 60);
  return Number.isFinite(minutes) ? minutes : null;
}

/** Minuty → napis do pola „w godzinach”: 120 → „2”, 90 → „1,5”, 45 → „0,75”. */
export function minutesToHoursText(minutes) {
  const hours = minutes / 60;
  return String(Math.round(hours * 100) / 100).replace('.', ',');
}

/** 720 → „12:00”, 1440 → „24:00”. */
export function minutesToTime(min) {
  const m = Math.max(0, Math.min(1440, Math.trunc(Number(min) || 0)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** „12:00” → 720, „24:00” → 1440. Zły napis → null. */
export function timeToMinutes(text) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const total = Number(match[1]) * 60 + Number(match[2]);
  return total <= 1440 ? total : null;
}

/** Pole <input type="time"> nie przyjmuje „24:00”: północ jako zamknięcie to tam „00:00”. */
export const toInputTime = (text) => (text === '24:00' ? '00:00' : text);
/** Zamknięcie „00:00” z pola czasu = północ następnego dnia („24:00”). */
export const closeFromInput = (text) => (text === '00:00' ? '24:00' : text);

/** Godziny z bazy ([{weekday, opens_min, closes_min}]) → 7 wierszy do formularza (brak dnia = zamknięte). */
export function hoursToRows(hours) {
  return WEEKDAY_NAMES.map((name, i) => {
    const row = (hours ?? []).find((h) => h.weekday === i + 1);
    return row
      ? { weekday: i + 1, name, closed: false, opens: minutesToTime(row.opens_min), closes: minutesToTime(row.closes_min) }
      : { weekday: i + 1, name, closed: true, opens: '12:00', closes: '22:00' };
  });
}

/**
 * Wiersze formularza godzin → ładunek dla bazy. Zwraca { ok: true, payload } albo { ok: false, errors: [napisy] }.
 * @param {{weekday:number, name?:string, closed:boolean, opens:string, closes:string}[]} rows
 */
export function validateHours(rows) {
  const errors = [];
  const payload = [];
  if (!Array.isArray(rows) || rows.length !== 7) return { ok: false, errors: ['Podaj godziny dla wszystkich 7 dni tygodnia.'] };
  for (const row of rows) {
    const name = WEEKDAY_NAMES[row.weekday - 1] ?? `Dzień ${row.weekday}`;
    if (row.closed) { payload.push({ weekday: row.weekday, closed: true }); continue; }
    const opens = timeToMinutes(row.opens);
    const closes = timeToMinutes(row.closes);
    if (opens === null || closes === null) { errors.push(`${name}: podaj godzinę otwarcia i zamknięcia albo zaznacz „zamknięte”.`); continue; }
    if (opens > 1439) { errors.push(`${name}: otwarcie musi być przed 24:00.`); continue; }
    if (closes <= opens) { errors.push(`${name}: zamknięcie musi być później niż otwarcie (do północy wpisz 24:00).`); continue; }
    payload.push({ weekday: row.weekday, opens_min: opens, closes_min: closes });
  }
  return errors.length ? { ok: false, errors } : { ok: true, payload };
}

/** Wybrane czasy przy stoliku + czas zaznaczony na start → { ok, durations, default } albo błąd. */
export function validateDurations(selected, defaultDuration) {
  const values = [...new Set((selected ?? []).map(Number))].sort((a, b) => a - b);
  const [lo, hi] = LIMITS.durationMin;
  if (values.length < LIMITS.durationsCount[0] || values.length > LIMITS.durationsCount[1]) {
    return { ok: false, error: `Wybierz od ${LIMITS.durationsCount[0]} do ${LIMITS.durationsCount[1]} czasów przy stoliku.` };
  }
  if (values.some((v) => !Number.isInteger(v) || v < lo || v > hi || v % 15 !== 0)) {
    return { ok: false, error: 'Czas przy stoliku: od 30 minut do 8 godzin, co 15 minut.' };
  }
  if (!values.includes(Number(defaultDuration))) {
    return { ok: false, error: 'Czas zaznaczony na start musi być jednym z wybranych czasów.' };
  }
  return { ok: true, durations: values, default: Number(defaultDuration) };
}

function inRange(value, [lo, hi]) {
  return Number.isInteger(value) && value >= lo && value <= hi;
}

/**
 * Pola formularza zasad (same napisy z inputów) → łatka dla staff_update_settings.
 * Zwraca { ok: true, patch } albo { ok: false, errors: { pole: komunikat } }.
 */
export function validateRules(form) {
  const { errors, patch } = checkRules(form);
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, patch };
}

/** Ustawienia z bazy → te same napisy, które daje formularz (punkt wyjścia do zmiany kilku pól). */
export function rulesForm({ settings: s, restaurant }) {
  const tr = s.rules_translations ?? {};
  return {
    maxParty: String(s.max_party), durations: s.durations_min, defaultDuration: s.default_duration_min,
    leadHours: minutesToHoursText(s.min_lead_min), horizonDays: String(s.booking_horizon_days),
    perPhone: String(s.max_active_per_phone), cancelHours: minutesToHoursText(s.guest_cancel_min_before),
    graceMin: String(s.noshow_grace_min), ...('soon_min' in s && { soonMin: String(s.soon_min) }),
    reminders: s.reminders, dailyDigest: s.daily_digest, digestHour: String(s.digest_hour),
    notifyEmail: restaurant.notify_email ?? '', rulesText: s.rules_text ?? '',
    translations: { en: tr.en ?? '', de: tr.de ?? '', uk: tr.uk ?? '' },
  };
}

/**
 * Zmiana jednej grupy zasad: sprawdza i wysyła tylko jej pola (keys = nazwy w bazie; błędy tłumaczeń to rules_en/de/uk).
 * Reszta ustawień nie jest ani blokowana cudzym błędem, ani nadpisywana.
 */
export function validateRulesPart(state, edits, keys) {
  const { errors, patch } = checkRules({ ...rulesForm(state), ...edits });
  const mine = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
  const bad = mine(errors);
  return Object.keys(bad).length ? { ok: false, errors: bad } : { ok: true, patch: mine(patch) };
}

/** Próg żółtego stolika: jedyne ustawienie, które zmienia też obsługa. Ta sama postać odpowiedzi co validateRulesPart. */
export function validateSoon(value) {
  const soon = parseInteger(value);
  return inRange(soon, LIMITS.soonMin)
    ? { ok: true, patch: { soon_min: soon } }
    : { ok: false, errors: { soon_min: `Ile minut przed rezerwacją: od ${LIMITS.soonMin[0]} do ${LIMITS.soonMin[1]}.` } };
}

function checkRules(form) {
  const errors = {};
  const patch = {};

  const maxParty = parseInteger(form.maxParty);
  if (!inRange(maxParty, LIMITS.maxParty)) errors.max_party = `Maksymalna grupa online: liczba od ${LIMITS.maxParty[0]} do ${LIMITS.maxParty[1]}.`;
  else patch.max_party = maxParty;

  const durations = validateDurations(form.durations, form.defaultDuration);
  if (!durations.ok) errors.durations_min = durations.error;
  else { patch.durations_min = durations.durations; patch.default_duration_min = durations.default; }

  const lead = hoursToMinutes(form.leadHours);
  if (lead === null || !inRange(lead, LIMITS.leadMin)) errors.min_lead_min = 'Najpóźniej przed wizytą: od 0 do 48 godzin (np. 1 albo 1,5).';
  else patch.min_lead_min = lead;

  const horizon = parseInteger(form.horizonDays);
  if (!inRange(horizon, LIMITS.horizonDays)) errors.booking_horizon_days = 'Jak daleko naprzód: od 1 do 365 dni.';
  else patch.booking_horizon_days = horizon;

  const perPhone = parseInteger(form.perPhone);
  if (!inRange(perPhone, LIMITS.perPhone)) errors.max_active_per_phone = 'Limit rezerwacji na numer: od 1 do 20.';
  else patch.max_active_per_phone = perPhone;

  const cancel = hoursToMinutes(form.cancelHours);
  if (cancel === null || !inRange(cancel, LIMITS.cancelMin)) errors.guest_cancel_min_before = 'Termin odwołania z maila: od 0 do 48 godzin przed wizytą.';
  else patch.guest_cancel_min_before = cancel;

  const grace = parseInteger(form.graceMin);
  if (!inRange(grace, LIMITS.graceMin)) errors.noshow_grace_min = 'Próg „nie przyszedł”: od 0 do 120 minut.';
  else patch.noshow_grace_min = grace;

  if (form.soonMin !== undefined) {       // pole jest tylko wtedy, gdy baza je zna
    const soon = validateSoon(form.soonMin);
    Object.assign(soon.ok ? patch : errors, soon.patch ?? soon.errors);
  }

  patch.reminders = Boolean(form.reminders);
  patch.daily_digest = Boolean(form.dailyDigest);

  const digestHour = parseInteger(form.digestHour);
  if (!inRange(digestHour, LIMITS.digestHour)) errors.digest_hour = 'Godzina porannego maila: od 5 do 14.';
  else patch.digest_hour = digestHour;

  const emailRaw = String(form.notifyEmail ?? '').trim();
  if (!emailRaw) patch.notify_email = null;
  else {
    const email = normalizeEmail(emailRaw);
    if (!email) errors.notify_email = 'Adres e-mail wygląda na niepoprawny (np. biuro@restauracja.pl).';
    else patch.notify_email = email;
  }

  const rules = String(form.rulesText ?? '').trim();
  if (rules.length > LIMITS.rulesChars) errors.rules_text = `Treść zasad jest za długa: najwyżej ${LIMITS.rulesChars} znaków (jest ${rules.length}).`;
  else patch.rules_text = rules;

  const translations = {};
  for (const lang of ['en', 'de', 'uk']) {
    const text = String(form.translations?.[lang] ?? '').trim();
    if (text.length > LIMITS.rulesChars) errors[`rules_${lang}`] = `Tłumaczenie (${lang.toUpperCase()}) jest za długie: najwyżej ${LIMITS.rulesChars} znaków (jest ${text.length}).`;
    else if (text) translations[lang] = text;
  }
  patch.rules_translations = translations;

  return { errors, patch };
}

/** Nowy stolik / zmiana stolika. Zwraca { ok, value } albo { ok: false, errors: { pole: komunikat } }. */
export function validateTable({ label, seats, minParty }, { needLabel = true } = {}) {
  const errors = {};
  const value = {};
  if (needLabel) {
    const text = String(label ?? '').trim();
    if (!text || text.length > LIMITS.tableLabelChars) errors.label = `Oznaczenie stolika: od 1 do ${LIMITS.tableLabelChars} znaków (np. „5” albo „okno 2”).`;
    else value.label = text;
  }
  const s = parseInteger(seats);
  if (!inRange(s, LIMITS.tableSeats)) errors.seats = 'Liczba miejsc przy stoliku: od 1 do 30.';
  else value.seats = s;
  const m = parseInteger(minParty === '' || minParty === undefined ? '1' : minParty);
  if (!Number.isInteger(m) || m < 1 || (Number.isInteger(s) && m > s)) errors.min_party = '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.';
  else value.min_party = m;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

/**
 * Odpowiedź bazy / wyjątek → jeden komunikat po polsku dla człowieka.
 * Baza odmawia z gotowym `message` (zakresy, kolizje z rezerwacjami) — pokazujemy go w całości.
 */
export function settingsErrorMessage(resOrError) {
  if (resOrError && resOrError.ok === false) {
    return resOrError.message || 'Nie udało się zapisać. Spróbuj ponownie.';
  }
  const text = String(resOrError?.message ?? '');
  if (text.includes('owner_only')) return 'Ustawienia może zmieniać tylko właściciel restauracji.';
  if (resOrError?.code === '42501' || text.includes('forbidden')) return 'To konto straciło dostęp do panelu.';
  return 'Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.';
}
