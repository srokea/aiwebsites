// „Baza” kopii lokalnej: zmyślone dane panelu (rsaas/client/demo-api.js) + to, co robi gość na stronie.
// Reguły gościa przepisane z funkcji SQL: slot_error, free_tables, create_reservation, change_reservation_by_token…
import { randomBytes } from 'node:crypto';
import { createDemoApi } from '../rsaas/client/demo-api.js';
import { addDays, isoWeekday } from '../rsaas/client/format.js';

const MIN = 60000;
const MAX_CHANGES = 5;
const MAX_OPEN_INQUIRIES = 3;

// Jak w rsaas/supabase/new_restaurant.sql
const RESTAURANT = { name: 'Alticcio', address: 'Hala Targowa, Plac Dominikański 1, 80-844 Gdańsk', phone: '531 122 360' };
const RULES = {
  pl: 'Stolik rezerwujesz na wybrany czas: 1,5, 2, 2,5 albo 3 godziny.\nOnline przyjmujemy rezerwacje dla grup do 8 osób, najpóźniej godzinę przed przyjściem i najwcześniej 60 dni naprzód.\nNa jeden numer telefonu możesz mieć jednocześnie dwie aktywne rezerwacje.\nZmienić termin albo odwołać rezerwację możesz z linku w mailu, do 2 godzin przed wizytą. Później zadzwoń: 531 122 360.',
  en: 'You book a table for the time you choose: 1.5, 2, 2.5 or 3 hours.\nOnline we take bookings for up to 8 people, at least an hour ahead and up to 60 days ahead.\nOne phone number can have two active bookings at a time.\nYou can change or cancel using the link in your email, up to 2 hours before your visit. After that, call us: 531 122 360.',
};

/**
 * Zwraca { api, rpc, mails, addMail }.
 * api: metody panelu, rpc: funkcje bazy wołane przez stronę gościa i rsaas/server.
 * onChange(kind, dates): zmiana na żywo.
 */
export function createBase({ now, storage, onChange = () => {} }) {
  let db;
  const rpc = {};
  const fail = (error) => ({ ok: false, error });

  const api = createDemoApi({
    now,
    storage,
    extend: (_, inner) => { db = inner; },
  });

  function prepare() {
    const s = db.state;
    if (s.kopia) return;
    Object.assign(s, { kopia: true, mails: [] });
    s.restaurant.name = RESTAURANT.name;
    s.settings.rules_text = RULES.pl;
    s.settings.rules_translations = { en: RULES.en };
  }
  prepare();

  const demoReset = api.reset;
  api.reset = () => { demoReset(); prepare(); db.changed('reservations', 'waitlist', 'inquiries'); };

  // ——— Które dni się zmieniły (strona gościa odświeża tylko swój dzień) ———
  const daySigns = () => {
    const out = new Map();
    for (const r of db.state.reservations) {
      if (r.status !== 'confirmed') continue;
      const day = db.dayOf(r.start);
      out.set(day, `${out.get(day) ?? ''}|${r.id},${r.start},${r.end},${r.tableIds}`);
    }
    return out;
  };
  let signs = daySigns();
  api.onReservationsChange(() => {
    const next = daySigns();
    const days = [...new Set([...signs.keys(), ...next.keys()])].filter((d) => signs.get(d) !== next.get(d));
    signs = next;
    onChange('reservations', days);
  });
  api.onWaitlistChange(() => onChange('waitlist', []));
  api.onInquiriesChange(() => onChange('inquiries', []));

  // ——— Reguły ———

  const SLOT = 30;
  const settings = () => db.state.settings;
  const hoursFor = (date) => db.state.hours.find((h) => h.weekday === isoWeekday(date));
  const today = () => db.dayOf(now());

  function slotError(date, start, duration, party) {
    const s = settings();
    if (!date || start === null || !duration || !party) return 'invalid';
    if (!s.durations_min.includes(duration)) return 'invalid_duration';
    if (party < 1 || party > s.max_party) return 'invalid_party';
    const oh = hoursFor(date);
    if (!oh) return 'closed';
    if (start < oh.opens_min || (start - oh.opens_min) % SLOT !== 0 || start + duration > oh.closes_min) return 'outside_hours';
    if (date > addDays(today(), s.booking_horizon_days)) return 'beyond_horizon';
    const from = db.ts(date, start);
    if (from < now() + s.min_lead_min * MIN) return 'too_soon';
    if (db.state.closures.some((c) => c.start < from + duration * MIN && from < c.end)) return 'blocked';
    return null;
  }
  const freeTables = (from, to, party, ignore) => db.state.tables
    .filter((t) => t.active && party >= t.min_party && party <= t.seats && !db.taken([t.id], from, to, ignore))
    .sort((a, b) => a.seats - b.seats || a.sort - b.sort || a.id - b.id);

  function slots(date, party, duration, ignore) {
    const oh = hoursFor(date);
    if (!oh || !db.state.restaurant.online_booking) return [];
    const out = [];
    for (let m = oh.opens_min; m <= oh.closes_min - duration; m += SLOT) {
      if (slotError(date, m, duration, party)) continue;
      const from = db.ts(date, m);
      if (freeTables(from, from + duration * MIN, party, ignore).length) out.push({ start_time: db.clock(from) });
    }
    return out;
  }

  function closedDates() {
    const out = [];
    for (let i = 0; i <= settings().booking_horizon_days; i++) {
      const date = addDays(today(), i);
      const oh = hoursFor(date);
      if (!oh) continue;
      const to = db.ts(date, oh.closes_min);
      let at = db.ts(date, oh.opens_min);
      for (const c of [...db.state.closures].sort((a, b) => a.start - b.start)) if (c.start <= at && c.end > at) at = c.end;
      if (at >= to) out.push(date);
    }
    return out;
  }

  // ——— Gość z linku ———

  const byToken = (token) => (token ? db.state.reservations.find((r) => r.token === token) : undefined);
  const giveToken = (r) => { r.token ??= randomBytes(32).toString('hex'); return r.token; };

  function guestView(r) {
    const deadline = r.start - settings().guest_cancel_min_before * MIN;
    const open = r.status === 'confirmed' && now() < deadline;
    return {
      ...db.json(r), status: r.status, is_past: r.start <= now(), cancellable: open, changeable: open,
      attendance_confirmed: Boolean(r.guest_confirmed_at), cancel_min_before: settings().guest_cancel_min_before,
      deadline_date: db.dayOf(deadline), deadline_time: db.clock(deadline),
    };
  }
  const mailPayload = (r) => ({
    reservation: db.json(r), restaurant: RESTAURANT, to: r.guest_email, lang: r.lang,
    cancel_min_before: settings().guest_cancel_min_before, cancellable: guestView(r).cancellable, confirmable: !r.guest_confirmed_at,
  });

  Object.assign(rpc, {
    get_public_config: () => ({
      ok: true,
      restaurant: { id: 'kopia', ...RESTAURANT, active: db.state.restaurant.online_booking },
      settings: { ...settings(), inquiries: Boolean(db.state.restaurant.notify_email) },
      hours: db.state.hours,
      closed_dates: closedDates(),
    }),
    get_available_slots: (a) => (settings().durations_min.includes(a.p_duration) ? slots(a.p_date, a.p_party, a.p_duration) : []),

    create_reservation(a) {
      const again = db.state.reservations.find((r) => r.request_id === a.p_request_id);
      if (again) return { ok: true, created: false, reservation: db.json(again), restaurant: RESTAURANT };
      if (!db.state.restaurant.online_booking) return fail('closed_online');
      const error = slotError(a.p_date, db.toMin(a.p_time), a.p_duration, a.p_party);
      if (error) return fail(error);
      const active = db.state.reservations.filter((r) => r.guest_phone === a.p_phone && r.status === 'confirmed' && r.end > now()).length;
      if (active >= settings().max_active_per_phone) return fail('limit');
      const start = db.ts(a.p_date, db.toMin(a.p_time));
      const end = start + a.p_duration * MIN;
      const table = freeTables(start, end, a.p_party)[0];
      if (!table) return fail('slot_taken');
      const r = {
        id: db.newId('r'), request_id: a.p_request_id, tableIds: [table.id], start, end, party_size: a.p_party,
        guest_id: db.guestByPhone(a.p_phone, a.p_name, start).id, guest_name: a.p_name, guest_phone: a.p_phone, guest_email: a.p_email, comment: a.p_comment,
        status: 'confirmed', source: 'online', ref: a.p_ref ?? null, lang: a.p_lang ?? 'pl', revision: 0, staff_revision: 0, created_at: db.iso(now()),
      };
      const token = giveToken(r);
      db.state.reservations.push(r);
      db.changed('reservations');
      return {
        ok: true, created: true, reservation: db.json(r), restaurant: RESTAURANT, cancel_token: token,
        cancel_min_before: settings().guest_cancel_min_before, cancellable: guestView(r).cancellable,
      };
    },

    reservation_by_token(a) {
      const r = byToken(a.p_token);
      return r ? { ok: true, reservation: guestView(r) } : fail('not_found');
    },
    confirm_attendance_by_token(a) {
      const r = byToken(a.p_token);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed' || r.start <= now()) return fail('too_late');
      r.guest_confirmed_at ??= db.iso(now());
      db.changed('reservations');
      return { ok: true, reservation: guestView(r) };
    },
    cancel_reservation_by_token(a) {
      const r = byToken(a.p_token);
      if (!r) return fail('not_found');
      if (r.status !== 'confirmed') return fail('already_cancelled');
      if (!guestView(r).cancellable) return fail('too_late');
      Object.assign(r, { status: 'cancelled', cancelled_via: 'guest' });
      db.changed('reservations');
      return { ok: true, reservation: guestView(r) };
    },
    available_slots_for_change(a) {
      const r = byToken(a.p_token);
      return r && guestView(r).changeable && settings().durations_min.includes(a.p_duration) ? slots(a.p_date, a.p_party, a.p_duration, r.id) : [];
    },
    change_reservation_by_token(a) {
      const r = byToken(a.p_token);
      if (!r) return fail('not_found');
      if (!guestView(r).changeable) return fail('too_late');
      if (!db.state.restaurant.online_booking) return fail('closed_online');
      if (r.revision >= MAX_CHANGES) return fail('too_many_changes');
      const error = slotError(a.p_date, db.toMin(a.p_time), a.p_duration, a.p_party);
      if (error) return fail(error);
      const start = db.ts(a.p_date, db.toMin(a.p_time));
      const end = start + a.p_duration * MIN;
      if (start === r.start && end === r.end && a.p_party === r.party_size) return fail('unchanged');
      const table = freeTables(start, end, a.p_party, r.id)[0];
      if (!table) return fail('slot_taken');
      Object.assign(r, { tableIds: [table.id], start, end, party_size: a.p_party, revision: r.revision + 1, hold_from: null, guest_confirmed_at: null, eta_min: null, moved_from: null });
      db.changed('reservations');
      return { ok: true, ...mailPayload(r) };
    },

    create_inquiry(a) {
      const list = db.state.inquiries;
      if (!db.state.restaurant.notify_email) return fail('disabled');
      if (list.some((q) => q.request_id === a.p_request_id)) return { ok: true, created: false };
      if (a.p_date < today() || a.p_date > addDays(today(), 730)) return fail('invalid');
      if (a.p_kind === 'group' && a.p_party <= settings().max_party) return fail('too_small');
      if (list.filter((q) => q.status === 'new' && (q.guest_phone === a.p_phone || q.guest_email === a.p_email)).length >= MAX_OPEN_INQUIRIES) return fail('limit');
      const q = {
        id: db.newId('i'), request_id: a.p_request_id, kind: a.p_kind, date: a.p_date, time: a.p_time, party_size: a.p_party, guest_name: a.p_name,
        guest_phone: a.p_phone, guest_email: a.p_email, message: a.p_message, lang: a.p_lang, status: 'new', created_at: db.iso(now()), handled_at: null,
      };
      list.push(q);
      db.changed('inquiries');
      return { ok: true, created: true, inquiry: q, restaurant: RESTAURANT, notify_email: db.state.restaurant.notify_email };
    },

    // Maile wysyłane po zmianie w panelu (rsaas/server/api.js, sendClaimedMail)
    claim_confirmation_mail(a) {
      const r = byToken(a.p_token);
      return r?.guest_email ? { ok: true, kind: 'confirmed', ...mailPayload(r) } : fail('not_found');
    },
    claim_notice_mail(a) {
      const r = byToken(a.p_token);
      if (!r?.guest_email || !r.notice_kind) return fail('not_found');
      const kind = r.notice_kind;
      r.notice_kind = null;
      return { ok: true, kind, ...mailPayload(r) };
    },
    release_confirmation_mail: () => ({ ok: true }),
    release_notice_mail: () => ({ ok: true }),
    claim_guest_cancel_push: () => fail('not_found'),       // powiadomień na telefon kopia nie wysyła
  });

  // ——— Panel: tokeny, które działają na /odwolaj/, zamiast atrap z panelu próbnego ———

  const withToken = (name, field, kind) => {
    const original = api[name];
    api[name] = async (...args) => {
      const res = await original(...args);
      if (!res.ok || !res[field]) return res;
      const r = db.find(res.reservation?.id ?? args[0]);
      const token = giveToken(r);
      if (kind) r.notice_kind = kind;
      db.changed();
      return { ...res, [field]: token };
    };
  };
  withToken('createReservation', 'cancel_token');
  withToken('updateReservation', 'notice_token', 'changed');
  withToken('cancelWithNotice', 'notice_token', 'cancelled');
  withToken('restore', 'notice_token', 'confirmed');

  return {
    api,
    rpc,
    day: () => db.state.day,
    mails: () => db.state.mails,
    addMail(mail) {
      db.state.mails.unshift({ id: db.newId('m'), at: db.iso(now()), ...mail });
      db.state.mails.length = Math.min(db.state.mails.length, 50);
      db.changed();
    },
  };
}
