// DSaaS. Wszystko, co panel recepcji robi z Supabase i z funkcją /api/confirm.
// panel.js dostaje ten obiekt z zewnątrz, więc UI nie wie nic o Supabase.
import { makeClient } from './supabase.js';
import { CLINIC_SLUG } from '../config.js';

export function createPanelApi() {
  const supabase = makeClient({ persistSession: true });
  // id gabinetu ze slugu z config.js, ustalane przy sprawdzaniu uprawnień
  let clinicId = null;

  const rpc = async (name, args) => {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  };
  const S = CLINIC_SLUG;

  function liveChannel(name, table, cb, onStatus) {
    const channel = supabase
      .channel(name)
      .on('postgres_changes', {
        event: '*', schema: 'public', table,
        ...(clinicId && { filter: `clinic_id=eq.${clinicId}` }),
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
        // (grozi zakleszczeniem blokady sesji), więc odkładamy na następny takt.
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

    /** Czy zalogowany obsługuje TEN gabinet (slug ze strony). */
    async isStaff() {
      const mine = await rpc('my_clinics');
      const match = (mine ?? []).find((c) => c.slug === S);
      clinicId = match?.id ?? null;
      return Boolean(match);
    },

    config: () => rpc('staff_config', { p_slug: S }),
    requests: () => rpc('staff_requests', { p_slug: S }),
    setStatus: (id, status) => rpc('staff_set_request_status', { p_id: id, p_status: status }),

    /** { ok, request, confirm_token } albo { ok: false, error }. */
    schedule: (id, { date, time, location, duration }) => rpc('staff_schedule_request', {
      p_id: id, p_date: date, p_time: time, p_location: location, p_duration: duration,
    }),
    /** { ok, request, confirm_token } — nowy token potwierdzenia dla umówionej prośby z e-mailem. */
    resendConfirmation: (id) => rpc('staff_resend_confirmation', { p_id: id }),
    deleteRequest: (id) => rpc('staff_delete_request', { p_id: id }),

    patients: (query) => rpc('staff_patients', { p_slug: S, p_query: query ?? '' }),
    withdrawConsent: (id) => rpc('staff_withdraw_consent', { p_patient: id }),
    deletePatient: (id) => rpc('staff_delete_patient', { p_patient: id }),

    /** Mail z potwierdzeniem terminu do pacjenta (wysyła funkcja strony). */
    async sendConfirmation(token) {
      try {
        const res = await fetch('/api/confirm', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
        });
        return await res.json();
      } catch {
        return { ok: false, error: 'network' };
      }
    },

    /**
     * cb() przy każdej zmianie w prośbach tego gabinetu (filtr + RLS: tylko jego obsługa).
     * onStatus(live: boolean): czy połączenie na żywo działa.
     */
    onRequestsChange: (cb, onStatus) => liveChannel('panel-requests', 'appointment_requests', cb, onStatus),
  };
}
