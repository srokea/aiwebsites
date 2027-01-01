// RSaaS. Tryb pokazowy strony gościa: rezerwacja i zamówienia na zmyślonych danych, w przeglądarce.
// Nic nie jest wysyłane ani zapisywane w bazie. Dla stron, które pokazujemy restauracji przed uruchomieniem.
import { todayInWarsaw, nowMinutes, isoWeekday } from './format.js';
import { weekFromHours } from './hours-format.js';
import { priceLine, totals, timesToday } from './order-logic.js';

const ORDER_KEY = 'rsaas-pokaz-zamowienie';
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const clock = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const captcha = async (el, { onToken }) => {
  el.hidden = true;
  onToken('pokaz-pokaz-pokaz');
  return { reset: () => onToken('pokaz-pokaz-pokaz'), remove() {} };
};

/** Te same metody co createBookingApi. `restaurant`, `settings` i `hours` w kształcie get_public_config. */
export function createDemoBookingApi({ restaurant, settings, hours }) {
  return {
    async loadConfig() { return { restaurant: { active: true, ...restaurant }, settings, hours, closed_dates: [] }; },

    async getSlots(date, party, duration) {
      await wait(250);
      const day = weekFromHours(hours)?.[isoWeekday(date) - 1];
      if (!day) return [];
      const from = date === todayInWarsaw() ? Math.max(day[0], nowMinutes() + 60) : day[0];
      const out = [];
      for (let m = Math.ceil(from / 30) * 30; m + duration <= day[1]; m += 30) {
        // kilka godzin „zajętych”, zawsze tych samych dla danego dnia i liczby osób
        const seed = (Number(date.slice(8)) * 7 + m / 30 + party * 3) % 6;
        if (seed !== 0) out.push(clock(m));
      }
      return out;
    },

    async reserve(p) {
      await wait(700);
      const [h, m] = p.time.split(':').map(Number);
      return { ok: true, email: 'demo', reservation: { guest_name: p.name, date: p.date, time: p.time, end_time: clock(h * 60 + m + p.duration), party_size: p.party } };
    },
    async sendInquiry() { await wait(700); return { ok: true, email: 'skipped' }; },
    onAvailabilityChange: () => () => {},
    mountCaptcha: captcha,
  };
}

/** Te same metody co createOrderApi. `order`: { pickup, delivery, payments } jak w get_order_config. */
export function createDemoOrderApi({ menu, hours, order }) {
  return {
    async loadConfig() {
      const day = weekFromHours(hours)?.[isoWeekday(todayInWarsaw()) - 1];
      // Pokaz działa o każdej porze: poza godzinami otwarcia udajemy, że jest popołudnie.
      const real = nowMinutes();
      const now = day && real >= day[0] && real < day[1] - 60 ? real : 17 * 60;
      return {
        ok: true, enabled: true, open: Boolean(day), menu, prep_min: null, delivery_min: null, ...order,
        times: timesToday(day, now, 30), delivery: { ...order.delivery, times: timesToday(day, now, 60) },
      };
    },
    async submit(p) {
      await wait(800);
      const lines = p.lines.map((l) => {
        const r = priceLine(menu, l);
        return { name: r.name, size_label: r.sizeLabel, options: r.optionNames, qty: l.qty, note: l.note ?? null, total: r.total };
      });
      const sum = totals(menu, p.lines, { mode: p.mode, delivery: order.delivery });
      const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
      const saved = {
        token, cancelled: false,
        order: {
          number: 7, mode: p.mode, when: p.when, lines, subtotal: sum.subtotal, delivery_fee: sum.fee, total: sum.total,
          payment: p.payment, created_at: new Date().toISOString(), reject_reason: null,
        },
      };
      sessionStorage.setItem(ORDER_KEY, JSON.stringify(saved));
      return { ok: true, order: saved.order, token, email: 'skipped', notified: true };
    },
    mountCaptcha: captcha,
  };
}

/** Status w trybie pokazowym: po 12 s „przyjęte”, po 40 s „gotowe” / „w drodze”. */
export function createDemoStatusApi({ restaurant }) {
  const read = () => { try { return JSON.parse(sessionStorage.getItem(ORDER_KEY)); } catch { return null; } };
  return {
    async lookup(token) {
      const saved = read();
      if (!saved || saved.token !== token) return { ok: false, error: 'not_found' };
      const age = (Date.now() - Date.parse(saved.order.created_at)) / 1000;
      const status = saved.cancelled ? 'cancelled' : age < 12 ? 'new' : age < 40 ? 'accepted' : saved.order.mode === 'delivery' ? 'on_the_way' : 'ready';
      const created = nowMinutes(new Date(saved.order.created_at));
      const eta = status === 'new' || status === 'cancelled' ? null : saved.order.when === 'asap' ? clock(created + 45) : saved.order.when;
      return { ok: true, restaurant, order: { ...saved.order, status, eta, overdue: false, cancellable: status === 'new' } };
    },
    async cancel(token) {
      const saved = read();
      if (!saved || saved.token !== token) return { ok: false, error: 'not_found' };
      sessionStorage.setItem(ORDER_KEY, JSON.stringify({ ...saved, cancelled: true }));
      return { ok: true };
    },
  };
}
