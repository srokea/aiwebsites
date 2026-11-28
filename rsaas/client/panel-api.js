// Wszystko, co panel właściciela robi z Supabase. js/panel.js dostaje ten obiekt z zewnątrz.
import { makeClient } from './supabase-client.js';
import { RESTAURANT_SLUG } from '../config.js';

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

    closures: (date) => rpc('staff_closures', { p_slug: S, p_date: date ?? null }),
    createClosure: (c) => rpc('staff_create_closure', {
      p_slug: S, p_from: c.from, p_to: c.to ?? null, p_start: c.start ?? null, p_end: c.end ?? null, p_reason: c.reason ?? '',
    }),
    deleteClosure: (id) => rpc('staff_delete_closure', { p_id: id }),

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
