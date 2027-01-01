// Kopia lokalna: zastępuje rsaas/client/supabase-client.js. Zamiast Supabase rozmawia z lokalnie/serwer.mjs.
import { onChange } from './lokalne-zmiany.js';

export function makeClient() {
  return {
    async rpc(name, args) {
      const res = await fetch(`/rest/v1/rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args ?? {}) });
      return res.ok ? { data: await res.json(), error: null } : { data: null, error: new Error(`${name}: HTTP ${res.status}`) };
    },
    /** Tylko kanał „availability” ze strony gościa. */
    channel() {
      let cb = () => {};
      let stop = () => {};
      const channel = {
        on(_type, _filter, fn) { cb = fn; return channel; },
        subscribe() { stop = onChange((kind, dates) => { if (kind === 'reservations') for (const date of dates) cb({ payload: { date } }); }); return channel; },
        unsubscribe() { stop(); },
      };
      return channel;
    },
    removeChannel(channel) { channel.unsubscribe(); },
  };
}
