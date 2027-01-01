// Panel próbny (/probny/): te same metody co panel-api.js, ale dane są zmyślone i siedzą w przeglądarce.
// Bez logowania, sieci i bazy. Reguły i kody błędów jak w funkcjach staff_* (rsaas/supabase/migrations).
import { todayInWarsaw, nowMinutes, addDays, isoWeekday } from './format.js';

const KEY = 'rsaas-probny';
const VERSION = 4;
const MIN = 60000;
const HOUR = 60 * MIN;

// ——— Czas w Warszawie ———

const dayOf = (ts) => todayInWarsaw(new Date(ts));
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const clock = (ts) => hm(nowMinutes(new Date(ts)));
const iso = (ts) => (ts ? new Date(ts).toISOString() : null);
const toMin = (text) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Dzień + minuty od północy (czas Warszawy) → znacznik czasu. */
function ts(date, min) {
  const [y, m, d] = date.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d, 0, min);
  const offset = (t) => {
    const [a, b, c] = dayOf(t).split('-').map(Number);
    return Date.UTC(a, b - 1, c, 0, nowMinutes(new Date(t))) - Math.floor(t / MIN) * MIN;
  };
  return utc - offset(utc - offset(utc));
}

// ——— Dane startowe ———

const HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens_min: 720, closes_min: weekday === 7 ? 1260 : 1380 }));

// [miejsca, od ilu osób, sala (null = główna), x, y, kształt]. Głównie dwójki i czwórki, pod ścianą kanapy.
const TABLES = [
  [2, 1, null, 12, 14, 'round'], [2, 1, null, 37, 14, 'round'], [2, 1, null, 63, 14, 'round'], [2, 1, null, 88, 14, 'round'],
  [4, 2, null, 12, 48, 'booth'], [4, 2, null, 37, 48, 'square'], [4, 2, null, 63, 48, 'square'], [4, 2, null, 88, 48, 'booth'],
  [6, 3, null, 27, 83, 'rect'], [8, 5, null, 72, 83, 'rect'],
  [2, 1, 'Ogródek', 20, 28, 'round'], [4, 2, 'Ogródek', 50, 62, 'square'], [6, 3, 'Ogródek', 79, 28, 'rect'],
];
// Rezerwacje to mała część ruchu: [ile dziennie] według dnia tygodnia (pn–nd).
const PER_DAY = [9, 9, 11, 13, 17, 18, 14];
const PARTIES = [2, 2, 2, 2, 2, 2, 3, 3, 4, 4, 4, 5, 6, 7];

const FIRST = ['Agnieszka', 'Michał', 'Natalia', 'Paweł', 'Julia', 'Krzysztof', 'Zuzanna', 'Łukasz', 'Monika', 'Wojtek', 'Karolina', 'Adam', 'Marta', 'Grzegorz', 'Weronika', 'Kamil', 'Joanna', 'Rafał', 'Patrycja', 'Szymon', 'Dominika', 'Mateusz', 'Iza', 'Damian', 'Gosia', 'Filip', 'Ola', 'Tomek', 'Kasia', 'Marek'];
const LAST = ['K.', 'M.', 'W.', 'N.', 'Z.', 'S.', 'B.', 'L.', 'P.', 'G.', 'R.', 'J.'];
const COMMENTS = ['Stolik przy oknie, jeśli się da', 'Urodziny, przyniesiemy tort', 'Będziemy z wózkiem', 'Rocznica', 'Przyjdziemy z psem', 'Prosimy o krzesełko dla dziecka'];
const NOTES = ['Lubi stolik przy oknie', 'Zawsze zamawia na start wodę z cytryną', 'Woli ciszej, z dala od baru', 'Stały gość, przychodzi w piątki'];

function random(seed) {
  let a = 2166136261;
  for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const overlaps = (a, b, c, d) => a < d && c < b;

function seed(at) {
  const today = dayOf(at);
  const rnd = random(today);
  const int = (n) => Math.floor(rnd() * n);
  const pick = (list) => list[int(list.length)];
  const state = {
    v: VERSION, day: today, seq: 0,
    restaurant: { name: 'Restauracja próbna', phone: '999 000 000', online_booking: true, notify_email: 'rezerwacje@example.com' },
    settings: {
      timezone: 'Europe/Warsaw', max_party: 8, durations_min: [90, 120, 150, 180], default_duration_min: 120, min_lead_min: 60,
      booking_horizon_days: 60, max_active_per_phone: 2, guest_cancel_min_before: 120, noshow_grace_min: 15, soon_min: 90, guest_retention_months: 12,
      reminders: true, daily_digest: true, digest_hour: 9, rules_text: 'Stolik trzymamy 15 minut.', rules_translations: {},
    },
    hours: HOURS.map((x) => ({ ...x })),
    tables: TABLES.map(([seats, min_party, room, x, y, shape], i) => ({ id: i + 1, label: String(i + 1), seats, min_party, active: true, room, pos_x: x, pos_y: y, shape, rotation: 0, room_scale: 1, sort: i + 1 })),
    reservations: [], guests: [], closures: [], inquiries: [], waitlist: [], history: [],
  };
  const id = (p) => `${p}-${++state.seq}`;

  const phone = () => `+48999${String(100000 + state.seq * 7 + int(7)).slice(-6)}`;
  const newGuest = () => {
    const regular = rnd() < 0.25;
    const g = {
      id: id('g'), name: `${pick(FIRST)} ${pick(LAST)}`, phone: phone(), note: regular && rnd() < 0.4 ? pick(NOTES) : null,
      base: { visits: regular ? 2 + int(8) : 0, no_shows: regular && rnd() < 0.1 ? 1 : 0, lates: regular && rnd() < 0.15 ? 1 : 0 },
      created_at: iso(at - (30 + int(200)) * 24 * HOUR), last_seen_at: iso(at - int(30) * 24 * HOUR),
    };
    state.guests.push(g);
    return g;
  };

  const busy = (date, tableId, from, to) => state.reservations.some((r) => r.date === date && r.tableIds.includes(tableId) && overlaps(r.start, r.end, from, to));
  const add = (date, tableIds, min, duration, party, extra = {}) => {
    const g = newGuest();
    const source = rnd() < 0.65 ? 'online' : 'phone';
    const start = ts(date, min);
    const r = {
      id: id('r'), date, tableIds, start, end: start + duration * MIN, party_size: party, guest_id: g.id, guest_name: g.name, guest_phone: g.phone,
      guest_email: rnd() < 0.4 ? `gosc${state.seq}@example.com` : null, comment: rnd() < 0.12 ? pick(COMMENTS) : null,
      status: 'confirmed', source, ref: source === 'online' && rnd() < 0.55 ? pick(['google', 'google', 'instagram', 'facebook']) : null,
      lang: rnd() < 0.08 ? pick(['en', 'de', 'uk']) : 'pl', revision: 0, staff_revision: 0,
      created_at: iso(Math.min(at, start) - (2 + int(200)) * HOUR), ...extra,
    };
    g.last_seen_at = iso(Math.max(Date.parse(g.last_seen_at), start));
    state.reservations.push(r);
    return r;
  };

  /** Najmniejszy wolny stolik dla tylu osób, jak w bazie; null = nic nie ma. */
  const smallest = (date, min, duration, party) => state.tables.filter((t) => t.seats >= party && t.min_party <= party)
    .sort((a, b) => a.seats - b.seats || a.id - b.id).find((t) => !busy(date, t.id, ts(date, min), ts(date, min + duration)));

  // Dziś, blisko bieżącej godziny: ktoś, kto powinien już być, ktoś, kto zaraz przyjdzie, i dwa stoliki z ulicy.
  const clockMin = nowMinutes(new Date(at));
  const hoursToday = HOURS[isoWeekday(today) - 1];
  const fits = (min, duration) => min >= hoursToday.opens_min && min + duration <= hoursToday.closes_min;
  /** Zdarzenie pod ręką o każdej porze dnia: stolik z listy, który jest wtedy wolny. */
  const place = (ids, min, duration, party, extra) => {
    const id = fits(min, duration) && ids.find((x) => !busy(today, x, ts(today, min), ts(today, min + duration)));
    return id ? add(today, [id], min, duration, party, { comment: null, lang: 'pl', ...extra }) : null;
  };
  const quarter = (min) => Math.floor(min / 15) * 15;
  const late = place([5, 8, 12, 2, 3, 4], quarter(clockMin - 16), 90, 2);      // 16–30 min po czasie, nikt nic nie kliknął
  place([1, 2, 3, 4, 11], quarter(clockMin) + 30, 90, 2);                       // ktoś zaraz przyjdzie
  // Dwa stoliki z ulicy, które obsługa zaznaczyła na planie; w tym dwie osoby przy stoliku na cztery.
  const walkIn = { source: 'walk_in', ref: null, guest_id: null, guest_name: 'Gość', guest_phone: null, guest_email: null };
  for (const [ids, ago, party] of [[[8, 5, 12], 52, 2], [[12, 11, 3], 21, 3]]) {
    const r = place(ids, clockMin - ago, 120, party, walkIn);
    if (r) r.created_at = iso(r.start);
  }

  for (let d = 0; d <= 8; d++) {
    const date = addDays(today, d);
    const hours = HOURS[isoWeekday(date) - 1];
    const opens = d === 3 ? 960 : hours.opens_min;      // tego dnia do 16:00 jest blokada
    if (d === 0) add(date, [6, 7], 1140, 150, 8, { source: 'phone', ref: null, comment: 'Urodziny, zsunięte dwa stoliki' });
    const count = Math.round(PER_DAY[isoWeekday(date) - 1] * (d <= 1 ? 1 : 1 - d * 0.08));      // im dalej, tym mniej już zapisanych
    for (let i = state.reservations.filter((r) => r.date === date).length, tries = 0; i < count && tries < 300; tries++) {
      // Trzy na cztery rezerwacje są na wieczór, reszta na obiad.
      const min = rnd() < 0.74 ? 1020 + 15 * int(15) : 720 + 30 * int(9);
      const party = pick(PARTIES);
      const duration = party > 4 || rnd() < 0.4 ? 120 : 90;
      if (min < opens || min + duration > hours.closes_min) continue;
      const table = smallest(date, min, duration, party);
      if (!table) continue;
      add(date, [table.id], min, duration, party);
      i++;
    }
  }

  // ——— Co się dziś już wydarzyło ———
  const mine = state.reservations.filter((r) => r.date === today).sort((a, b) => a.start - b.start || a.tableIds[0] - b.tableIds[0]);
  const bookedToday = mine.filter((r) => r.source !== 'walk_in' && r !== late && r.tableIds.length === 1);
  // Obsługa klika tylko czasem: reszta ma się zgadzać sama. Na odpowiedź „są czy nie” czeka tylko jeden stolik.
  for (const r of bookedToday) {
    if (r.start > at - 10 * MIN || (r.start < at - 45 * MIN && rnd() < 0.55)) continue;
    r.arrived_at = iso(Math.min(at, r.start + 3 * MIN));
    if (r.end <= at && rnd() < 0.5) Object.assign(r, { left_at: iso(r.end), planned_end: r.end });
  }
  const gone = bookedToday.find((r) => r.end <= at) ?? bookedToday.find((r) => r.start <= at - 45 * MIN);
  if (gone) Object.assign(gone, { status: 'no_show', arrived_at: null, left_at: null, planned_end: null });
  const seated = bookedToday.find((r) => r.arrived_at && !r.left_at && r.end > at);
  if (seated) seated.moved_from = String((seated.tableIds[0] % 8) + 1);
  const coming = bookedToday.filter((r) => r.start > at);
  coming.forEach((r, i) => { if (i % 3 === 0) r.guest_confirmed_at = iso(at - HOUR); });
  if (coming[1]) coming[1].eta_min = 15;
  const cancelled = coming.slice(2).slice(-2);
  cancelled.forEach((r, i) => Object.assign(r, { status: 'cancelled', cancelled_via: i ? 'staff' : 'guest', guest_confirmed_at: null }));

  // ——— Zapytania, blokada, liczby z poprzednich tygodni ———
  state.inquiries = [
    { id: id('i'), kind: 'group', date: addDays(today, 9), time: '18:00', party_size: 18, guest_name: 'Monika R.', guest_phone: phone(), guest_email: 'monika@example.com', message: 'Kolacja firmowa, czy da się zsunąć stoły?', lang: 'pl', status: 'new', created_at: iso(at - 5 * HOUR), handled_at: null },
    { id: id('i'), kind: 'exclusive', date: addDays(today, 24), time: '16:00', party_size: 40, guest_name: 'Adam W.', guest_phone: phone(), guest_email: 'adam@example.com', message: 'Chcielibyśmy wynająć cały lokal na urodziny.', lang: 'pl', status: 'new', created_at: iso(at - 26 * HOUR), handled_at: null },
  ];
  state.closures = [{ id: id('c'), start: ts(addDays(today, 3), 720), end: ts(addDays(today, 3), 960), reason: 'zamknięta impreza' }];
  const channels = [['online', 'google', 8], ['online', 'instagram', 6], ['online', '', 7], ['online', 'facebook', 3], ['phone', '', 9], ['walk_in', '', 5]];
  for (let d = 60; d >= 1; d--) {
    for (const [source, ref, base] of channels) {
      const bookings = Math.max(1, base - 3 + int(6));
      state.history.push({ day: addDays(today, -d), source, ref, bookings, guests: bookings * 2 + int(bookings * 2), no_shows: rnd() < 0.12 ? 1 : 0, cancelled: source !== 'walk_in' && rnd() < 0.2 ? 1 : 0 });
    }
  }
  for (const r of state.reservations) delete r.date;
  return state;
}

// ——— „Baza” ———

/** extend(api, wnętrze) pozwala dołożyć własne funkcje na tych samych danych (kopia lokalna: lokalnie/baza.mjs). */
export function createDemoApi({ now = () => Date.now(), storage = null, extend = null, role = 'owner' } = {}) {
  let state = load() ?? seed(now());
  const listeners = { reservations: new Set(), waitlist: new Set(), inquiries: new Set() };
  const requests = new Map();       // requestId → id rezerwacji

  function load() {
    try {
      const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
      return saved?.v === VERSION && saved.day === dayOf(now()) ? saved : null;
    } catch {
      return null;
    }
  }

  /** Po każdej zmianie: zapis i sygnał „na żywo”, jak z bazy. */
  function changed(...kinds) {
    try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* brak miejsca albo tryb prywatny: działa do odświeżenia */ }
    setTimeout(() => { for (const kind of kinds) for (const cb of listeners[kind]) cb(); }, 0);
  }
  const listen = (kind, cb) => { listeners[kind].add(cb); return () => listeners[kind].delete(cb); };

  const copy = (x) => JSON.parse(JSON.stringify(x));
  const ok = (extra = {}) => ({ ok: true, ...copy(extra) });
  const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
  const refuse = (error, message, extra = {}) => fail(error, { message, ...extra });
  const newId = (p) => `${p}-${++state.seq}`;
  const token = () => `probny-${++state.seq}`;
  const find = (id) => state.reservations.find((r) => r.id === id);
  const tableById = (id) => state.tables.find((t) => t.id === id);
  const sorted = () => [...state.tables].sort((a, b) => a.sort - b.sort || a.id - b.id);
  const labelOf = (r) => [...r.tableIds].sort((a, b) => (a !== r.tableIds[0]) - (b !== r.tableIds[0]) || a - b).map((id) => tableById(id).label).join(' + ');
  const seatsSum = (ids) => {
    if (new Set(ids).size !== ids.length) return 0;
    const list = ids.map(tableById);
    return list.every((t) => t?.active) ? list.reduce((n, t) => n + t.seats, 0) : 0;
  };

  // Zajętość jak private.table_holds: dwie potwierdzone rezerwacje nie mogą nachodzić na tym samym stoliku.
  const holdFrom = (r) => (r.hold_from > r.start && r.hold_from < r.end ? r.hold_from : r.start);
  const holder = (tableIds, from, to, ignore) => state.reservations.filter((r) => r.status === 'confirmed' && r.id !== ignore
    && r.tableIds.some((id) => tableIds.includes(id)) && overlaps(holdFrom(r), r.end, from, to));
  const taken = (tableIds, from, to, ignore) => holder(tableIds, from, to, ignore).length > 0;
  /** Kandydaci: wolne stoliki jak online, potem dowolny z miejscem. */
  const candidates = (party, from, to, ignore) => {
    const bySize = sorted().sort((a, b) => a.seats - b.seats).filter((t) => t.active && t.seats >= party && !taken([t.id], from, to, ignore));
    return [...bySize.filter((t) => t.min_party <= party), ...bySize].map((t) => [t.id]);
  };

  function guestByPhone(phone, name, start) {
    if (!phone) return null;
    let g = state.guests.find((x) => x.phone === phone);
    if (!g) {
      g = { id: newId('g'), name, phone, note: null, base: { visits: 0, no_shows: 0, lates: 0 }, created_at: iso(now()), last_seen_at: iso(start) };
      state.guests.push(g);
    }
    g.last_seen_at = iso(Math.max(Date.parse(g.last_seen_at), start));
    return g;
  }

  function counts(g, except) {
    const mine = state.reservations.filter((r) => r.guest_id === g.id && r.id !== except);
    const past = mine.filter((r) => r.status === 'confirmed' && r.end < now());
    return {
      visits: g.base.visits + past.length,
      no_shows: g.base.no_shows + mine.filter((r) => r.status === 'no_show').length,
      lates: g.base.lates + past.filter((r) => r.source !== 'walk_in' && Date.parse(r.arrived_at) - r.start > state.settings.noshow_grace_min * MIN).length,
    };
  }
  const guestJson = (g) => ({ id: g.id, name: g.name, phone: g.phone, note: g.note, created_at: g.created_at, last_seen_at: g.last_seen_at, ...counts(g) });

  const json = (r) => ({
    id: r.id, date: dayOf(r.start), time: clock(r.start), end_time: clock(r.end), starts_at: iso(r.start), ends_at: iso(r.end),
    duration_min: Math.round((r.end - r.start) / MIN), party_size: r.party_size, guest_name: r.guest_name, lang: r.lang, revision: r.revision + r.staff_revision,
  });

  function row(r) {
    const g = state.guests.find((x) => x.id === r.guest_id);
    const c = g ? counts(g, r.id) : { visits: 0, no_shows: 0, lates: 0 };
    return {
      id: r.id, start_time: clock(r.start), end_time: clock(r.end), starts_at: iso(r.start), ends_at: iso(r.end), party_size: r.party_size,
      table_label: labelOf(r), table_ids: [...r.tableIds], table_seats: r.tableIds.reduce((n, id) => n + tableById(id).seats, 0),
      guest_name: r.guest_name, guest_phone: r.guest_phone ?? null, guest_email: r.guest_email ?? null, comment: r.comment ?? null,
      status: r.status, cancelled_via: r.cancelled_via ?? null, source: r.source, ref: r.ref ?? null, lang: r.lang, revision: r.revision, created_at: r.created_at,
      guest_id: g?.id ?? null, guest_visits: c.visits, guest_no_shows: c.no_shows, guest_lates: c.lates, guest_note: g?.note ?? null,
      arrived_at: r.arrived_at ?? null, left_at: r.left_at ?? null, moved_from: r.moved_from ?? null, staff_changed_at: r.staff_changed_at ?? null,
      eta_min: r.eta_min ?? null, guest_confirmed_at: r.guest_confirmed_at ?? null,
    };
  }

  const closureJson = (c) => ({ id: c.id, from_date: dayOf(c.start), from_time: clock(c.start), to_date: dayOf(c.end), to_time: clock(c.end), reason: c.reason });

  // ——— Ustawienia ———

  const settingsJson = () => ({
    restaurant: state.restaurant,
    settings: state.settings,
    hours: state.hours,
    tables: [...sorted().filter((t) => t.active), ...sorted().filter((t) => !t.active)].map((t) => ({
      id: t.id, label: t.label, seats: t.seats, min_party: t.min_party, active: t.active, room: t.room,
      upcoming: state.reservations.filter((r) => r.tableIds.includes(t.id) && r.status === 'confirmed' && r.start > now()).length,
    })),
  });
  const upcoming = () => state.reservations.filter((r) => r.status === 'confirmed' && r.start > now()).sort((a, b) => a.start - b.start);
  function conflicts(lead, list) {
    const items = list.map((r) => ({ id: r.id, date: dayOf(r.start), time: clock(r.start), party_size: r.party_size, guest_name: r.guest_name, table_label: labelOf(r) }));
    const text = items.slice(0, 8).map((x) => `${x.date.split('-').reverse().join('.')} ${x.time} (${x.party_size} os.)`).join('; ');
    return refuse('conflicts', `${lead} Ta zmiana unieważniłaby rezerwacje na przyszłość: ${text}${items.length > 8 ? ` i ${items.length - 8} kolejnych` : ''}. Najpierw przenieś je albo anuluj (zakładka „Rezerwacje”), potem zmień ustawienie.`, { conflicts: items });
  }
  const biggest = (tables) => Math.max(0, ...tables.filter((t) => t.active).map((t) => t.seats));
  const tooSmall = (seats, maxParty) => refuse('max_party_exceeds_tables', `Największy włączony stolik ma ${seats} miejsc, a maksymalna grupa online to ${maxParty} osób. Zmniejsz maksymalną grupę albo zostaw większy stolik.`, { field: 'max_party' });

  const api = {
    reset() {
      try { storage?.removeItem(KEY); } catch { /* jw. */ }
      requests.clear();
      state = seed(now());
    },

    async getSession() { return { user: { email: 'probny@example.com' } }; },
    onAuthChange() { return () => {}; },
    async signIn() {},
    async signOut() {},
    async sendPasswordReset() {},
    async updatePassword() {},
    async isStaff() { return true; },

    async config() {
      const s = state.settings;
      return copy({
        version: 13, role,
        restaurant: { name: state.restaurant.name, active: state.restaurant.online_booking, notify_email: state.restaurant.notify_email },
        settings: s,
        tables: sorted().filter((t) => t.active).map(({ sort, active, min_party, ...t }) => t),
      });
    },
    async openingHours() { return copy(state.hours); },
    async dayReservations(date) {
      const sortOf = (r) => tableById(r.tableIds[0]).sort;
      return state.reservations.filter((r) => dayOf(r.start) === date).sort((a, b) => a.start - b.start || sortOf(a) - sortOf(b)).map(row);
    },

    async stats(from, to) {
      if (!from || !to || to < from) return fail('invalid');
      const live = state.reservations.map((r) => ({
        day: dayOf(r.start), source: r.source, ref: r.source === 'online' ? r.ref ?? '' : '',
        bookings: r.status === 'cancelled' ? 0 : 1, guests: r.status === 'cancelled' ? 0 : r.party_size,
        no_shows: r.status === 'no_show' ? 1 : 0, cancelled: r.status === 'cancelled' ? 1 : 0,
      }));
      const all = [...state.history, ...live];
      const channels = new Map();
      for (const x of all) {
        if (x.day < from || x.day > to) continue;
        const key = `${x.source}|${x.ref}`;
        const c = channels.get(key) ?? { source: x.source, ref: x.ref, bookings: 0, guests: 0, no_shows: 0, cancelled: 0 };
        for (const k of ['bookings', 'guests', 'no_shows', 'cancelled']) c[k] += x[k];
        channels.set(key, c);
      }
      return ok({
        from, to,
        channels: [...channels.values()].filter((c) => c.bookings || c.cancelled).sort((a, b) => b.bookings - a.bookings || b.guests - a.guests),
        oldest_day: all.reduce((m, x) => (!m || x.day < m ? x.day : m), null),
      });
    },

    // ——— Rezerwacje ———

    async createReservation(p) {
      const again = find(requests.get(p.requestId));
      if (again) return ok({ created: false, reservation: json(again) });
      const walk = p.source === 'walk_in';
      const minute = toMin(p.time);
      if (!p.requestId || (!walk && (p.source !== 'phone' || !p.date || minute === null))) return fail('invalid');
      const start = walk ? Math.floor(now() / MIN) * MIN : ts(p.date, minute);
      const name = p.name?.trim() || (walk ? 'Gość z ulicy' : null);
      const phone = p.phone?.trim() || null;
      const email = p.email?.trim().toLowerCase() || null;
      const ids = p.tableIds ?? [];
      if ((!walk && (start < now() - 12 * HOUR || start > now() + 366 * 24 * HOUR))
        || !(p.party >= 1 && p.party <= 50) || !(p.duration >= 15 && p.duration <= 480)
        || !name || name.length > 80 || (!walk && !phone) || ids.length > 8
        || (ids.length && seatsSum(ids) < p.party)) return fail('invalid');
      const end = start + p.duration * MIN;
      const tableIds = (ids.length ? [ids] : candidates(p.party, start, end)).find((c) => !taken(c, start, end));
      if (!tableIds) return fail(ids.length ? 'table_taken' : 'no_table');
      const r = {
        id: newId('r'), tableIds: [...tableIds], start, end, party_size: p.party, guest_id: guestByPhone(phone, name, start)?.id ?? null,
        guest_name: name, guest_phone: phone, guest_email: email, comment: p.comment?.trim() || null,
        status: 'confirmed', source: p.source, ref: null, lang: p.lang ?? 'pl', revision: 0, staff_revision: 0, created_at: iso(now()),
      };
      state.reservations.push(r);
      requests.set(p.requestId, r.id);
      const cancelToken = email ? token() : null;
      changed('reservations');
      return ok({ created: true, reservation: { ...json(r), table_label: labelOf(r) }, ...(cancelToken && { cancel_token: cancelToken }) });
    },

    async updateReservation(id, p) {
      const r = find(id);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed' || r.left_at) return fail('not_confirmed');
      if (Date.parse(p.seen?.start) !== r.start || Date.parse(p.seen?.end) !== r.end || p.seen?.party !== r.party_size) return fail('stale');
      const seated = Boolean(r.arrived_at) || r.source === 'walk_in';
      const minute = toMin(p.time);
      if (!p.date || minute === null || !(p.party >= 1 && p.party <= 50) || !(p.duration >= 15 && p.duration <= 480)) return fail('invalid');
      let start = ts(p.date, minute);
      const moved = start !== Math.floor(r.start / MIN) * MIN;
      if (!moved) start = r.start;
      else if (seated) return fail('arrived');
      else if (start < now() - 12 * HOUR || start > now() + 366 * 24 * HOUR) return fail('invalid');
      const end = start + p.duration * MIN;
      if (end <= now()) return fail('invalid');
      const term = moved || p.party !== r.party_size || end !== r.end;
      const old = [...r.tableIds];
      const wanted = p.tableIds?.length ? p.tableIds : null;
      if (wanted && (wanted.length > 8 || seatsSum(wanted) < p.party)) return fail('invalid');
      const options = wanted ? [wanted] : [...(seatsSum(old) >= p.party ? [old] : []), ...(seated ? [] : candidates(p.party, start, end, r.id))];
      const same = (ids) => ids.length === old.length && ids.every((x) => old.includes(x));
      const from = (ids) => (moved ? null : same(ids) ? r.hold_from : now() > start ? Math.floor(now() / MIN) * MIN : null);
      const tableIds = options.find((ids) => !taken(ids, from(ids) > start && from(ids) < end ? from(ids) : start, end, r.id));
      if (!tableIds) return fail(wanted ? 'table_taken' : 'no_table');
      const label = labelOf(r);
      Object.assign(r, {
        hold_from: from(tableIds), tableIds: [...tableIds], start, end, party_size: p.party,
        moved_from: moved ? null : same(tableIds) ? r.moved_from : labelOf({ ...r, tableIds }) === r.moved_from ? null : label,
        ...(term && { staff_changed_at: iso(now()), staff_revision: r.staff_revision + 1 }),
        ...(moved && { guest_confirmed_at: null, eta_min: null }),
      });
      const notice = p.notify && term && r.guest_email && r.start > now() ? token() : null;
      changed('reservations');
      return ok({ reservation: json(r), table_label: labelOf(r), ...(notice && { notice_token: notice }) });
    },

    async cancel(id) {
      const res = await api.cancelWithNotice(id, false);
      return res.ok ? { ok: true } : res;
    },
    async cancelWithNotice(id, notify) {
      const r = find(id);
      if (!r || r.status !== 'confirmed') return fail('not_found');
      const notice = notify && r.guest_email && r.start > now() ? token() : null;
      Object.assign(r, { status: 'cancelled', cancelled_via: 'staff', cancel_mailed: Boolean(notice) });
      changed('reservations');
      return ok(notice ? { notice_token: notice } : {});
    },
    async restore(id) {
      const r = find(id);
      if (!r || r.status !== 'cancelled') return fail('not_found');
      if (r.end <= now()) return fail('too_late');
      if (!seatsSum(r.tableIds) || taken(r.tableIds, holdFrom(r), r.end, r.id)) return fail('table_taken');
      const notice = r.guest_email && r.start > now() && (r.cancelled_via === 'guest' || r.cancel_mailed) ? token() : null;
      Object.assign(r, { status: 'confirmed', cancelled_via: null, staff_revision: r.staff_revision + 1 });
      changed('reservations');
      return ok(notice ? { notice_token: notice } : {});
    },

    async markArrived(id, arrived = true) {
      const r = find(id);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed') return fail('not_confirmed');
      if (arrived && now() < r.start - HOUR) return fail('too_early');
      r.arrived_at = arrived ? iso(now()) : null;
      changed('reservations');
      return ok();
    },
    async markLeft(id, left = true) {
      const r = find(id);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed' || left === Boolean(r.left_at)) return fail('not_confirmed');
      if (left) {
        if (now() < r.start) return fail('too_early');
        const end = Math.min(r.end, Math.max(Math.floor(now() / MIN) * MIN, holdFrom(r) + MIN));
        Object.assign(r, { left_at: iso(now()), planned_end: r.end, end });
      } else {
        const end = r.planned_end ?? r.end;
        if (taken(r.tableIds, holdFrom(r), end, r.id)) return fail('table_taken');
        Object.assign(r, { left_at: null, planned_end: null, end });
      }
      changed('reservations');
      return ok();
    },
    async extend(id, minutes = 30) {
      const r = find(id);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed' || r.left_at) return fail('not_confirmed');
      if (!(minutes >= 5 && minutes <= 240) || now() < r.start || now() > r.end + 3 * HOUR) return fail('invalid');
      const end = Math.max(r.end, Math.floor(now() / MIN) * MIN) + minutes * MIN;
      if (end - r.start > 16 * HOUR) return fail('invalid');
      if (taken(r.tableIds, holdFrom(r), end, r.id)) {
        const next = Math.min(...holder(r.tableIds, r.end, end, r.id).map(holdFrom));
        return fail('table_taken', { next_time: Number.isFinite(next) ? clock(next) : null });
      }
      r.end = end;
      changed('reservations');
      return ok({ end_time: clock(end) });
    },
    async setEta(id, minutes = null) {
      const r = find(id);
      if (minutes !== null && !(minutes >= 5 && minutes <= 180)) return fail('invalid');
      if (!r || r.status !== 'confirmed' || r.arrived_at) return fail('not_confirmed');
      r.eta_min = minutes;
      changed('reservations');
      return ok();
    },
    async markNoShow(id) {
      const r = find(id);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed') return fail('not_confirmed');
      if (r.arrived_at || r.left_at) return fail('arrived');
      if (now() < r.start + (state.settings.noshow_grace_min + (r.eta_min ?? 0)) * MIN) return fail('too_early');
      r.status = 'no_show';
      changed('reservations');
      return ok();
    },
    async undoNoShow(id) {
      const r = find(id);
      if (!r || r.status !== 'no_show') return fail('not_found');
      if (taken(r.tableIds, holdFrom(r), r.end, r.id)) return fail('table_taken');
      r.status = 'confirmed';
      changed('reservations');
      return ok();
    },

    // Maile i powiadomienia: odpowiedź jak z serwera, nic nie wychodzi.
    async sendConfirmation() { return { ok: true, email: 'sent' }; },
    async sendNotice() { return { ok: true, email: 'sent' }; },
    async pushConfig() { return { enabled: true, demo: true }; },
    async pushSubscribe() { return { ok: true }; },
    async pushUnsubscribe() { return { ok: true }; },

    // ——— Oczekujący i blokady ———

    async waitlist(date) {
      return state.waitlist.filter((w) => w.day === date).map(({ day, ...w }) => ({ ...w }));
    },
    async waitlistAdd(w) {
      const today = dayOf(now());
      const name = w.name?.trim();
      const time = w.time?.trim() || null;
      if (!w.date || w.date < today || w.date > addDays(today, 366) || (time && toMin(time) === null)
        || !(w.party >= 1 && w.party <= 50) || !name || name.length > 80 || (w.note ?? '').length > 200) return fail('invalid');
      if (state.waitlist.filter((x) => x.day === w.date).length >= 50) return fail('limit');
      const item = { id: newId('w'), day: w.date, time, party_size: w.party, guest_name: name, guest_phone: w.phone || null, note: w.note?.trim() || null, created_at: iso(now()) };
      state.waitlist.push(item);
      changed('waitlist');
      return ok({ id: item.id });
    },
    async waitlistRemove(id) {
      const at = state.waitlist.findIndex((w) => w.id === id);
      if (at < 0) return fail('not_found');
      state.waitlist.splice(at, 1);
      changed('waitlist');
      return ok();
    },

    async closures(date) {
      const list = state.closures.filter((c) => (date ? overlaps(c.start, c.end, ts(date, 0), ts(addDays(date, 1), 0)) : c.end > now()));
      return list.sort((a, b) => a.start - b.start).map(closureJson);
    },
    async createClosure(c) {
      const reason = (c.reason ?? '').trim();
      if (!c.from || reason.length > 120) return fail('invalid');
      let start;
      let end;
      if (!c.start && !c.end) {
        const to = c.to || c.from;
        if (to < c.from || to > addDays(c.from, 365)) return fail('invalid');
        start = ts(c.from, 0);
        end = ts(addDays(to, 1), 0);
      } else {
        const a = toMin(c.start);
        let b = c.end === '24:00' ? 1440 : toMin(c.end);
        if (a === null || b === null) return fail('invalid');
        if (b <= a) b += 1440;
        start = ts(c.from, a);
        end = ts(c.from, b);
      }
      if (end <= now()) return fail('in_past');
      const item = { id: newId('c'), start, end, reason };
      state.closures.push(item);
      const affected = state.reservations.filter((r) => r.status === 'confirmed' && overlaps(r.start, r.end, start, end)).sort((a, b) => a.start - b.start)
        .map((r) => ({ id: r.id, date: dayOf(r.start), time: clock(r.start), party_size: r.party_size, guest_name: r.guest_name, guest_phone: r.guest_phone }));
      changed('reservations');
      return ok({ closure: closureJson(item), affected });
    },
    async deleteClosure(id) {
      const at = state.closures.findIndex((c) => c.id === id);
      if (at < 0) return fail('not_found');
      state.closures.splice(at, 1);
      changed('reservations');
      return ok();
    },

    // ——— Ustawienia restauracji ———

    async getSettings() { return ok(settingsJson()); },
    async updateSettings(patch) {
      const { online_booking: online, notify_email: email, ...rest } = patch ?? {};
      if (!Object.keys(patch ?? {}).length) return refuse('invalid', 'Brak zmian do zapisania.');
      const unknown = Object.keys(rest).find((k) => !(k in state.settings));
      if (unknown) return refuse('unknown_field', `Nieznane ustawienie: ${unknown}.`, { field: unknown });
      const next = { ...state.settings, ...rest };
      if (!next.durations_min.includes(next.default_duration_min)) return refuse('default_not_in_durations', 'Domyślny czas przy stoliku musi być jednym z wybranych czasów.', { field: 'default_duration_min' });
      if ('max_party' in rest && biggest(state.tables) < next.max_party) return tooSmall(biggest(state.tables), next.max_party);
      state.settings = copy(next);
      if (online !== undefined) state.restaurant.online_booking = online;
      if (email !== undefined) state.restaurant.notify_email = email;
      changed();
      return ok(settingsJson());
    },
    async setSoonMin(minutes) {
      state.settings.soon_min = minutes;
      changed();
      return ok({ settings: { soon_min: minutes } });
    },
    async setOpeningHours(hours) {
      if (!Array.isArray(hours) || hours.length !== 7) return refuse('invalid', 'Podaj godziny dla wszystkich 7 dni tygodnia (albo „zamknięte”).', { field: 'hours' });
      const next = hours.filter((h) => !h.closed).map(({ weekday, opens_min, closes_min }) => ({ weekday, opens_min, closes_min })).sort((a, b) => a.weekday - b.weekday);
      const shortest = Math.min(...state.settings.durations_min);
      if (next.some((h) => h.closes_min - h.opens_min < shortest)) return refuse('hours_too_short', `Godziny otwarcia są krótsze niż najkrótszy czas przy stoliku (${shortest} min).`, { field: 'hours' });
      const fits = (list, r) => {
        const start = nowMinutes(new Date(r.start));
        const h = list.find((x) => x.weekday === isoWeekday(dayOf(r.start)));
        return Boolean(h) && start >= h.opens_min && start + (r.end - r.start) / MIN <= h.closes_min;
      };
      const bad = upcoming().filter((r) => fits(state.hours, r) && !fits(next, r));
      if (bad.length) return conflicts('Nie zapisano godzin otwarcia.', bad);
      state.hours = next;
      changed('reservations');
      return ok(settingsJson());
    },
    async addTable(t) {
      const label = String(t.label ?? '').trim();
      const min = t.min_party ?? 1;
      if (!label || label.length > 20) return refuse('invalid', 'Oznaczenie stolika: od 1 do 20 znaków.', { field: 'label' });
      if (!(t.seats >= 1 && t.seats <= 30)) return refuse('invalid', 'Liczba miejsc przy stoliku: od 1 do 30.', { field: 'seats' });
      if (!(min >= 1 && min <= t.seats)) return refuse('invalid', '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.', { field: 'min_party' });
      if (state.tables.some((x) => x.label.toLowerCase() === label.toLowerCase())) return refuse('label_taken', `Stolik „${label}” już jest na liście (także wyłączony). Wybierz inne oznaczenie.`, { field: 'label' });
      if (state.tables.length >= 60) return refuse('too_many_tables', 'Można mieć najwyżej 60 stolików.', { field: 'tables' });
      const last = state.tables.reduce((n, x) => Math.max(n, x.id), 0);
      state.tables.push({ id: last + 1, label, seats: t.seats, min_party: min, active: true, room: t.room?.trim() || null, pos_x: null, pos_y: null, shape: 'square', rotation: 0, room_scale: 1, sort: last + 1 });
      changed('reservations');
      return ok(settingsJson());
    },
    async updateTable(id, p) {
      const t = tableById(id);
      if (!t) return refuse('not_found', 'Nie ma takiego stolika.');
      const seats = p.seats ?? t.seats;
      const min = p.min_party ?? t.min_party;
      const active = p.active ?? t.active;
      const room = p.room === undefined || p.room === null ? t.room : p.room.trim() || null;
      if (!(seats >= 1 && seats <= 30)) return refuse('invalid', 'Liczba miejsc przy stoliku: od 1 do 30.', { field: 'seats' });
      if (!(min >= 1 && min <= seats)) return refuse('invalid', '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.', { field: 'min_party' });
      const bad = t.active ? upcoming().filter((r) => r.tableIds.includes(id) && (!active || (r.tableIds.length === 1
        ? r.party_size >= t.min_party && r.party_size <= t.seats && !(r.party_size >= min && r.party_size <= seats)
        : r.party_size > seatsSum(r.tableIds) - t.seats + seats))) : [];
      if (bad.length) return conflicts(active ? `Nie zapisano zmian stolika „${t.label}”.` : `Nie wyłączono stolika „${t.label}”.`, bad);
      const largest = biggest(state.tables.map((x) => (x === t ? { seats, active } : x)));
      if (largest < state.settings.max_party) return tooSmall(largest, state.settings.max_party);
      if (room !== t.room) Object.assign(t, { pos_x: null, pos_y: null });
      Object.assign(t, { seats, min_party: min, active, room });
      changed('reservations');
      return ok(settingsJson());
    },
    async setTableLayout(items) {
      if (!items?.length || items.some((x) => !tableById(x.id))) return refuse('not_found', 'Nie ma takiego stolika.', { field: 'layout' });
      for (const x of items) {
        const t = tableById(x.id);
        if (x.x !== undefined) Object.assign(t, { pos_x: x.x, pos_y: x.y });
        if (x.shape) t.shape = x.shape;
        if (x.rotation !== undefined) t.rotation = x.rotation;
        if (x.room_scale !== undefined) t.room_scale = x.room_scale;
      }
      changed();
      return ok({ tables: sorted().map(({ id, pos_x, pos_y, shape, rotation }) => ({ id, pos_x, pos_y, shape, rotation })) });
    },

    // ——— Zapytania i goście ———

    async inquiries() {
      return copy(state.inquiries).sort((a, b) => (b.status === 'new') - (a.status === 'new') || a.date.localeCompare(b.date));
    },
    async setInquiryStatus(id, status) {
      if (!['new', 'handled'].includes(status)) return fail('invalid');
      const q = state.inquiries.find((x) => x.id === id);
      if (!q) return fail('not_found');
      Object.assign(q, { status, handled_at: status === 'handled' ? iso(now()) : null });
      changed('inquiries');
      return ok();
    },

    async guests(query) {
      const text = (query ?? '').trim().toLowerCase();
      const digits = text.replace(/\D/g, '');
      return state.guests
        .filter((g) => !text || g.name.toLowerCase().includes(text) || (digits.length >= 3 && g.phone.includes(digits)))
        .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at))
        .slice(0, 50)
        .map(guestJson);
    },
    async guest(id) {
      const g = state.guests.find((x) => x.id === id);
      if (!g) return fail('not_found');
      const history = state.reservations.filter((r) => r.guest_id === id).sort((a, b) => b.start - a.start).slice(0, 50).map((r) => ({
        date: dayOf(r.start), time: clock(r.start), party_size: r.party_size,
        outcome: r.status !== 'confirmed' ? r.status : r.end < now() ? 'visit' : 'upcoming',
      }));
      return ok({ guest: guestJson(g), history });
    },
    async updateGuestNote(id, note) {
      const g = state.guests.find((x) => x.id === id);
      if ((note ?? '').trim().length > 500) return fail('invalid');
      if (!g) return fail('not_found');
      g.note = note?.trim() || null;
      changed('reservations');
      return ok();
    },
    async deleteGuest(id) {
      const g = state.guests.find((x) => x.id === id);
      if (!g) return fail('not_found');
      state.inquiries = state.inquiries.filter((q) => q.guest_phone !== g.phone);
      state.waitlist = state.waitlist.filter((w) => w.guest_phone !== g.phone);
      // Przyszłe, potwierdzone rezerwacje zostają (bez profilu), reszta tego numeru znika.
      state.reservations = state.reservations.filter((r) => r.guest_phone !== g.phone || (r.status === 'confirmed' && r.end > now()));
      for (const r of state.reservations) if (r.guest_id === id) r.guest_id = null;
      state.guests = state.guests.filter((x) => x !== g);
      changed('reservations', 'waitlist');
      return ok();
    },

    onReservationsChange(cb, onStatus) {
      onStatus?.(true);
      return listen('reservations', cb);
    },
    onInquiriesChange(cb) { return listen('inquiries', cb); },
    onWaitlistChange(cb) { return listen('waitlist', cb); },
  };
  extend?.(api, { get state() { return state; }, now, ts, dayOf, clock, toMin, iso, find, taken, labelOf, guestByPhone, newId, changed, json });
  return api;
}
