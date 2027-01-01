// Gość z ulicy: dwa stuknięcia i stolik jest zajęty, bez formularza. Wpisywanie jest dobrowolne: panel działa też bez tego,
// a zysk jest taki, że strona nie odda zajętego stolika komuś innemu.
import { h } from './dom.js';
import { formatPeople, nowMinutes, todayInWarsaw, isoWeekday } from './format.js';
import { formatSeats } from './panel-floor.js';
import { roomsOf, soonMin } from './floor-plan.js';
import { seatSlot, seatOptions, walkInOptions } from './phone-slots.js';

const MAX_BUTTONS = 8;
const SHOWN = 5;
/** Tyle zwykle siedzi ktoś, kto wszedł z ulicy. */
const STAY_MIN = 90;

/** @param {object} ctx { api, tables, settings, reservations, toast, changed(), openForm(kind, opts) } */
export function createWalkIn({ api, tables, settings, reservations, toast, changed, openForm }) {
  const when = () => ({ now: nowMinutes(), duration: STAY_MIN, soon: soonMin(settings) });

  async function sit(table, party, { minutes, end }) {
    reservations.close();
    let res = null;
    try {
      res = await api.createReservation({ requestId: crypto.randomUUID(), source: 'walk_in', date: null, time: null, party, duration: minutes, name: null, phone: null, email: null, comment: null, tableIds: [table.id], lang: 'pl' });
    } catch (err) { console.error('Panel: gość z ulicy', err); }
    const undo = async () => {
      let back = null;
      try { back = await api.cancel(res.reservation.id); } catch (err) { console.error('Panel: cofnięcie gościa z ulicy', err); }
      toast(back?.ok ? `Stolik ${table.label} znów jest wolny.` : 'Nie udało się cofnąć.', !back?.ok);
      changed();
    };
    toast(res?.ok ? `Stolik ${table.label}: ${formatPeople(party)}, zajęty do ${res.reservation.end_time ?? end}.` : res?.error === 'table_taken' ? 'Ten stolik jest już zajęty.' : 'Nie udało się. Sprawdź połączenie i spróbuj ponownie.', !res?.ok, res?.ok ? undo : null);
    changed();
  }

  const numbers = (count, onPick, attrs) => h('div', { class: 'pn-seat-nums', role: 'group', 'aria-label': 'Ilu gości' }, Array.from({ length: Math.min(count, MAX_BUTTONS) }, (_, i) => h('button', { type: 'button', class: 'pn-btn', text: String(i + 1), ...attrs(i + 1), onclick: () => onPick(i + 1) })));
  const more = (preset) => h('button', { type: 'button', class: 'pn-link', text: 'Większa grupa albo inny czas', onclick: () => { reservations.close(); openForm('walk_in', { preset: preset() }); } });

  return {
    /** W oknie wolnego stolika: „Ilu gości?” i gotowe. null, gdy nikogo nie da się tu teraz posadzić. */
    forTable(table, rows) {
      const slot = seatSlot(table, rows, when());
      if (!slot) return null;
      return h('div', { class: 'pn-seat' }, [
        h('p', { class: 'pn-label', text: 'Usiadł ktoś bez rezerwacji? Ilu gości:' }),
        slot.next ? h('p', { class: 'pn-seat-warn', text: `Uwaga: rezerwacja na ${slot.next}. Goście muszą wyjść do ${slot.end}.` }) : null,
        numbers(table.seats, (n) => sit(table, n, slot), (n) => ({ 'aria-label': `${formatPeople(n)}, stolik zajęty do ${slot.end}` })),
        h('p', { class: 'pn-hint', text: `Stolik będzie zajęty do ${slot.end}. Nie musisz tego zaznaczać, ale wtedy ktoś może go zarezerwować przez stronę.` }),
        more(() => ({ tableIds: [table.id] })),
      ]);
    },

    /** Przycisk „+ Gość z ulicy” z każdego widoku: najpierw ilu, potem stolik z listy (najmniejszy, który pasuje, jest pierwszy). */
    async open() {
      const list = h('div', { class: 'pn-seat-list', 'aria-live': 'polite' }, h('p', { class: 'pn-meta', text: 'Sprawdzam, co jest wolne…' }));
      let party = Math.min(2, Math.max(1, ...tables.map((t) => t.seats)));
      let day = null;
      const nums = numbers(Math.max(1, ...tables.map((t) => t.seats)), (n) => { party = n; draw(); }, () => ({}));
      const manyRooms = roomsOf(tables).length > 1;
      const roomOf = (t) => (manyRooms ? ` · ${roomsOf(tables).find((r) => r.tables.includes(t)).name}` : '');

      function draw() {
        [...nums.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === party)));
        if (!day) return;
        const ask = { ...when(), party };
        const options = seatOptions(tables, day.rows, ask).slice(0, SHOWN);
        if (!options.length) {
          const { next } = walkInOptions(tables, day.rows, { ...ask, closes: day.closes });
          list.replaceChildren(h('p', { text: `Nie ma teraz wolnego stolika na ${formatPeople(party)}.${next ? ` Najbliższy: ok. ${next.time}, stolik ${next.table.label}.` : ''}` }));
          return;
        }
        list.replaceChildren(h('p', { class: 'pn-label', text: 'Gdzie siadają?' }), h('ul', { class: 'pn-lines' }, options.map(({ table, ...slot }) => h('li', {}, h('button', { type: 'button', class: 'pn-line', onclick: () => sit(table, party, slot) }, [
          h('strong', { class: 'pn-line-who', text: `Stolik ${table.label}` }),
          h('span', { class: 'pn-meta', text: `${formatSeats(table.seats)}${roomOf(table)} · ${slot.next ? 'tylko ' : ''}do ${slot.end}` }),
          slot.next ? h('span', { class: 'pn-line-warn', text: `potem rezerwacja ${slot.next}` }) : null,
        ])))));
      }

      reservations.showModal('Gość z ulicy', [
        h('p', { class: 'pn-label', text: 'Ilu gości?' }), nums, list,
        more(() => ({ party })),
        h('p', { class: 'pn-hint', text: 'Wpisywanie gości z ulicy jest dobrowolne. Rezerwacje działają też bez tego.' }),
      ]);
      draw();
      try {
        const today = todayInWarsaw();
        const [rows, hours] = await Promise.all([api.dayReservations(today), api.openingHours()]);
        day = { rows, closes: hours.find((x) => x.weekday === isoWeekday(today))?.closes_min };
        draw();
      } catch (err) {
        console.error('Panel: gość z ulicy, wolne stoliki', err);
        list.replaceChildren(h('p', { text: 'Nie udało się sprawdzić, co jest wolne. Sprawdź połączenie i spróbuj ponownie.' }));
      }
    },
  };
}
