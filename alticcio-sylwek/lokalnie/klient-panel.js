// Kopia lokalna: zastępuje rsaas/client/panel-api.js. Każda metoda panelu idzie do lokalnie/serwer.mjs.
// Logowanie jest na niby: wpuszcza każdy e-mail i hasło.
import { onChange } from './lokalne-zmiany.js';

const OUT = 'kopia-wylogowany';
const SESSION = { user: { email: 'kopia@example.com' } };

export function createPanelApi() {
  const authListeners = new Set();
  const emit = (event, session) => setTimeout(() => { for (const cb of authListeners) cb(event, session); }, 0);
  const on = (kind, cb) => onChange((changed) => { if (changed === kind) cb(); });

  async function call(method, args) {
    while (args.length && args.at(-1) === undefined) args.pop();       // JSON zamieniłby undefined na null
    const res = await fetch('/lokalnie/panel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args }) });
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    return res.json();
  }
  async function mail(path, token) {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
    return res.json().catch(() => ({ ok: false, error: 'network' }));
  }

  const own = {
    async getSession() { return localStorage.getItem(OUT) ? null : SESSION; },
    onAuthChange(cb) { authListeners.add(cb); return () => authListeners.delete(cb); },
    async signIn() { localStorage.removeItem(OUT); emit('SIGNED_IN', SESSION); },
    async signOut() { localStorage.setItem(OUT, '1'); emit('SIGNED_OUT', null); },
    async sendPasswordReset() {},
    async updatePassword() {},
    sendConfirmation: (token) => mail('/api/confirm-mail', token),
    sendNotice: (token) => mail('/api/staff-mail', token),
    onReservationsChange(cb, onStatus) { onStatus?.(true); return on('reservations', cb); },
    onInquiriesChange: (cb) => on('inquiries', cb),
    onWaitlistChange: (cb) => on('waitlist', cb),
  };
  return new Proxy(own, {
    get: (target, name) => target[name] ?? (typeof name === 'string' && name !== 'then' ? (...args) => call(name, args) : undefined),
  });
}
