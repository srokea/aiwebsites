// Wszystko, co panel właściciela robi z Supabase. js/panel.js dostaje ten obiekt z zewnątrz.
import { makeClient } from './supabase-client.js';
import { RESTAURANT_SLUG } from '../config.js';
import { currentSubscription } from './panel-push.js';

export function createPanelApi() {
  const supabase = makeClient({ persistSession: true });
  // id restauracji z config.js (RESTAURANT_SLUG), ustalane przy sprawdzaniu uprawnień
  let restaurantId = null;

  const rpc = async (name, args) => {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  };
  const S = RESTAURANT_SLUG;

  function liveChannel(name, table, cb, onStatus) {
    const channel = supabase
      .channel(name)
      .on('postgres_changes', {
        event: '*', schema: 'public', table,
        ...(restaurantId && { filter: `restaurant_id=eq.${restaurantId}` }),
      }, () => cb())
      .subscribe((status) => onStatus?.(status === 'SUBSCRIBED'));
    return () => supabase.removeChannel(channel);
  }

  return {
    async getSession() {
      const { data } = await supabase.auth.getSession();
      return data.session;
    },

    /** cb(event, session). Zwraca funkcję wyrejestrowującą. */
    onAuthChange(cb) {
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        // supabase-js: nie wołać innych metod klienta synchronicznie wewnątrz tego callbacku
        // (grozi zakleszczeniem blokady sesji) — odkładamy na następny takt.
        setTimeout(() => cb(event, session), 0);
      });
      return () => data.subscription.unsubscribe();
    },

    async signIn(email, password) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    },

    async signOut() {
      // Wylogowany telefon nie dostaje powiadomień: zdejmujemy go z listy (przeglądarka zachowuje zgodę,
      // przy następnym logowaniu panel sam zapisze urządzenie z powrotem).
      try {
        const sub = await currentSubscription();
        if (sub) await rpc('staff_push_unsubscribe', { p_slug: S, p_endpoint: sub.endpoint });
      } catch (err) {
        console.error('Panel: wypisanie urządzenia przy wylogowaniu', err);
      }
      await supabase.auth.signOut();
    },

    async sendPasswordReset(email) {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${location.origin}${location.pathname}`,
      });
      if (error) throw error;
    },

    async updatePassword(password) {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },

    /** Czy zalogowany obsługuje TĘ restaurację (slug ze strony). */
    async isStaff() {
      const mine = await rpc('my_restaurants');
      const match = (mine ?? []).find((r) => r.slug === S);
      restaurantId = match?.id ?? null;
      return Boolean(match);
    },

    config: () => rpc('staff_config', { p_slug: S }),
    /** Godziny otwarcia: [{ weekday: 1..7, opens_min, closes_min }], brak dnia = zamknięte. */
    openingHours: async () => (await rpc('get_public_config', { p_slug: S }))?.hours ?? [],
    dayReservations: (date) => rpc('staff_reservations', { p_slug: S, p_date: date }),
    stats: (from, to) => rpc('staff_stats', { p_slug: S, p_from: from, p_to: to }),
    cancel: (id) => rpc('cancel_reservation', { p_id: id }),
    markNoShow: (id) => rpc('staff_mark_no_show', { p_id: id }),
    undoNoShow: (id) => rpc('staff_undo_no_show', { p_id: id }),
    markArrived: (id, arrived = true) => rpc('staff_mark_arrived', { p_id: id, p_arrived: arrived }),

    /** Telefon / z ulicy. { ok, reservation, cancel_token? } albo { ok: false, error }. */
    createReservation: (r) => rpc('staff_create_reservation', {
      p_slug: S, p_request_id: r.requestId, p_source: r.source, p_date: r.date ?? null, p_time: r.time ?? null,
      p_party: r.party, p_duration: r.duration, p_name: r.name ?? null, p_phone: r.phone ?? null,
      p_email: r.email ?? null, p_comment: r.comment ?? null, p_table_id: r.tableId ?? null, p_lang: r.lang ?? 'pl',
    }),

    /** Mail z potwierdzeniem do gościa rezerwacji telefonicznej (wysyła funkcja strony). */
    async sendConfirmation(token) {
      try {
        const res = await fetch('/api/confirm-mail', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
        });
        return await res.json();
      } catch {
        return { ok: false, error: 'network' };
      }
    },

    /** Czy serwer ma skonfigurowane powiadomienia push i jaki jest klucz publiczny VAPID. Błąd = wyłączone. */
    async pushConfig() {
      try {
        const res = await fetch('/api/push-config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        return res.ok ? await res.json() : { enabled: false };
      } catch {
        return { enabled: false };
      }
    },
    /** Zapis urządzenia tej osoby: { endpoint, p256dh, auth, userAgent }. Odpowiedź { ok } albo { ok: false, error }. */
    pushSubscribe: (s) => rpc('staff_push_subscribe', {
      p_slug: S, p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth, p_user_agent: s.userAgent ?? null,
    }),
    pushUnsubscribe: (endpoint) => rpc('staff_push_unsubscribe', { p_slug: S, p_endpoint: endpoint }),

    closures: (date) => rpc('staff_closures', { p_slug: S, p_date: date ?? null }),
    createClosure: (c) => rpc('staff_create_closure', {
      p_slug: S, p_from: c.from, p_to: c.to ?? null, p_start: c.start ?? null, p_end: c.end ?? null, p_reason: c.reason ?? '',
    }),
    deleteClosure: (id) => rpc('staff_delete_closure', { p_id: id }),

    // Ustawienia (tylko właściciel; baza odmawia komukolwiek innemu). Odpowiedź: { ok, … } albo { ok: false, error, message }.
    getSettings: () => rpc('staff_get_settings', { p_slug: S }),
    updateSettings: (patch) => rpc('staff_update_settings', { p_slug: S, p_patch: patch }),
    setOpeningHours: (hours) => rpc('staff_set_opening_hours', { p_slug: S, p_hours: hours }),
    addTable: (t) => rpc('staff_add_table', { p_slug: S, p_label: t.label, p_seats: t.seats, p_min_party: t.min_party ?? 1 }),
    updateTable: (id, t) => rpc('staff_update_table', {
      p_slug: S, p_table_id: id, p_seats: t.seats ?? null, p_min_party: t.min_party ?? null, p_active: t.active ?? null,
    }),

    /** Plan sali (tylko właściciel): items = [{ id, x, y, shape, rotation }], jedna transakcja. { ok, tables } albo { ok: false, message }. */
    setTableLayout: (items) => rpc('staff_set_table_layout', { p_slug: S, p_layout: items }),

    inquiries: () => rpc('staff_inquiries', { p_slug: S }),
    setInquiryStatus: (id, status) => rpc('staff_set_inquiry_status', { p_id: id, p_status: status }),

    guests: (query) => rpc('staff_guests', { p_slug: S, p_query: query ?? '' }),
    guest: (id) => rpc('staff_guest', { p_guest: id }),
    updateGuestNote: (id, note) => rpc('staff_update_guest_note', { p_guest: id, p_note: note }),
    deleteGuest: (id) => rpc('staff_delete_guest', { p_guest: id }),

    /**
     * cb() przy każdej zmianie w rezerwacjach tej restauracji (filtr + RLS: tylko jej obsługa).
     * onStatus(live: boolean) — czy połączenie na żywo działa.
     */
    onReservationsChange: (cb, onStatus) => liveChannel('panel-reservations', 'reservations', cb, onStatus),
    onInquiriesChange: (cb) => liveChannel('panel-inquiries', 'inquiries', cb),
  };
}
