// Strona /odwolaj/ (rezerwacja z linku w mailu): podgląd, odwołanie i zmiana terminu.
// Token z maila jest jedynym „hasłem”. Zapis zmiany idzie przez /api/change (stamtąd wychodzi mail z nowym terminem).
import { makeClient } from './supabase-client.js';
import { RESTAURANT_SLUG } from '../config.js';

const TIMEOUT_MS = 12000;
const CHANGE_TIMEOUT_MS = 25000;

function withTimeout(promise, label, ms = TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: brak odpowiedzi po ${ms / 1000} s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function createCancelApi() {
  const supabase = makeClient({ persistSession: false });

  async function rpc(name, args) {
    const { data, error } = await withTimeout(supabase.rpc(name, args), name);
    if (error) throw error;
    return data;
  }

  return {
    lookup: (token) => rpc('reservation_by_token', { p_token: token }),
    confirm: (token) => rpc('confirm_attendance_by_token', { p_token: token }),
    async cancel(token) {
      const res = await rpc('cancel_reservation_by_token', { p_token: token });
      if (res?.ok) {
        // powiadomienie dla obsługi; gdy nie wyjdzie, gościa to nie obchodzi (odwołanie i tak jest zapisane)
        fetch('/api/cancelled', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {});
      }
      return res;
    },

    /** Reguły restauracji do wyboru nowego terminu (czasy, maks. grupa, godziny, zamknięte dni). */
    async config() {
      const data = await rpc('get_public_config', { p_slug: RESTAURANT_SLUG });
      if (!data?.ok) throw new Error(`konfiguracja: ${data?.error ?? 'brak danych'}`);
      return data;
    },

    /** Wolne godziny przy zmianie — własny stolik gościa się nie liczy. */
    async slots(token, date, party, duration) {
      const data = await rpc('available_slots_for_change', { p_token: token, p_date: date, p_party: party, p_duration: duration });
      return (data ?? []).map((row) => row.start_time);
    },

    /** { ok, reservation, email } albo { ok: false, error }. Nigdy nie rzuca. */
    async change(payload) {
      let res;
      try {
        res = await withTimeout(fetch('/api/change', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }), 'zmiana', CHANGE_TIMEOUT_MS);
      } catch {
        return { ok: false, error: 'network' };
      }
      try {
        return await res.json();
      } catch {
        return { ok: false, error: 'server' };
      }
    },
  };
}
