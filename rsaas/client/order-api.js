// RSaaS. Wszystko, co zamówienia gościa robią z siecią: Supabase (odczyt po slugu i po tokenie),
// /api/order (zapis) i Turnstile. order.js i order-status.js dostają te obiekty z zewnątrz.
import { makeClient } from './supabase-client.js';
import { createBookingApi } from './booking-api.js';
import { RESTAURANT_SLUG } from '../config.js';

const TIMEOUT_MS = 12000;
const ORDER_TIMEOUT_MS = 25000;

function withTimeout(promise, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: brak odpowiedzi`)), TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

async function rpc(supabase, name, args) {
  const { data, error } = await withTimeout(supabase.rpc(name, args), name);
  if (error) throw error;
  return data;
}

export function createOrderApi({ theme = 'light' } = {}) {
  const supabase = makeClient({ persistSession: false });
  return {
    async loadConfig() {
      const data = await rpc(supabase, 'get_order_config', { p_slug: RESTAURANT_SLUG });
      if (!data?.ok) throw new Error(`zamówienia: ${data?.error ?? 'brak danych'}`);
      return data;
    },

    /** { ok, order, token, email } albo { ok: false, error }. Nigdy nie rzuca. */
    async submit(payload) {
      let res;
      try {
        res = await fetch('/api/order', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
        });
      } catch {
        return { ok: false, error: 'network' };
      }
      try { return await res.json(); } catch { return { ok: false, error: 'server' }; }
    },

    mountCaptcha: createBookingApi({ theme }).mountCaptcha,
  };
}

/** Strona /zamowienie/#token. */
export function createOrderStatusApi() {
  const supabase = makeClient({ persistSession: false });
  return {
    lookup: (token) => rpc(supabase, 'get_order_by_token', { p_token: token }),
    /** Przez serwer, nie wprost do bazy: restauracja musi dostać wiadomość, że ma nie gotować. */
    async cancel(token) {
      const res = await fetch('/api/order-cancel', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
      });
      return res.json();
    },
  };
}
