// „+ Gość”: ktoś wszedł bez rezerwacji. Nie pytamy, na ile, bo nikt tego nie wie, ani nie zakładamy, że to obsługa wybiera stolik:
// pokazujemy salę, a stuknięcie w stolik, przy którym usiedli, kończy sprawę. Wpisywanie jest dobrowolne, zysk jest taki,
// że strona nie odda zajętego stolika komuś innemu.
import { h } from './dom.js';
import { formatPeople, nowMinutes, todayInWarsaw } from './format.js';
import { createSeatPicker } from './panel-floor.js';
import { roomsOf, soonMin } from './floor-plan.js';
import { seatSlot, seatOptions } from './phone-slots.js';

const MAX_BUTTONS = 8;
/** Tyle zwykle siedzi ktoś bez rezerwacji. Po tym czasie stolik zwalnia się sam, jeśli nikt wcześniej nie kliknie „Goście wyszli”. */
const STAY_MIN = 90;

/** @param {object} ctx { api, tables, settings, reservations, toast, changed(), openForm(kind, opts) } */
export function createWalkIn({ api, tables, settings, reservations, toast, changed, openForm }) {
  const when = () => ({ now: nowMinutes(), duration: STAY_MIN, soon: soonMin(settings) });

  async function sit(table, party, { minutes, next }) {
    reservations.close();
    let res = null;
    try {
      res = await api.createReservation({ requestId: crypto.randomUUID(), source: 'walk_in', date: null, time: null, party, duration: minutes, name: 'Gość', phone: null, email: null, comment: null, tableIds: [table.id], lang: 'pl' });
    } catch (err) { console.error('Panel: gość bez rezerwacji', err); }
    const undo = async () => {
      let back = null;
      try { back = await api.cancel(res.reservation.id); } catch (err) { console.error('Panel: cofnięcie gościa bez rezerwacji', err); }
      toast(back?.ok ? `Stolik ${table.label} znów jest wolny.` : 'Nie udało się cofnąć.', !back?.ok);
      changed();
    };
    toast(res?.ok ? `Stolik ${table.label}: ${formatPeople(party)}.${next ? ` O ${next} jest tu rezerwacja.` : ''}` : res?.error === 'table_taken' ? 'Ten stolik jest już zajęty.' : 'Nie udało się. Sprawdź połączenie i spróbuj ponownie.', !res?.ok, res?.ok ? undo : null);
    changed();
  }

  const numbers = (count, onPick, attrs) => h('div', { class: 'pn-seat-nums', role: 'group', 'aria-label': 'Ilu gości' }, Array.from({ length: Math.min(count, MAX_BUTTONS) }, (_, i) => h('button', { type: 'button', class: 'pn-btn', text: String(i + 1), ...attrs(i + 1), onclick: () => onPick(i + 1) })));
  const more = (text, preset) => h('button', { type: 'button', class: 'pn-link', text, onclick: () => { reservations.close(); openForm('walk_in', { preset: preset() }); } });

  return {
    /** W oknie wolnego stolika: „Ilu gości?” i gotowe. null, gdy nikogo nie da się tu teraz posadzić. */
    forTable(table, rows) {
      const slot = seatSlot(table, rows, when());
      if (!slot) return null;
      return h('div', { class: 'pn-seat' }, [
        h('p', { class: 'pn-label', text: 'Ktoś tu usiadł bez rezerwacji? Ilu gości:' }),
        slot.next ? h('p', { class: 'pn-seat-warn', text: `O ${slot.next} jest tu rezerwacja. Uprzedź gości.` }) : null,
        numbers(table.seats, (n) => sit(table, n, slot), (n) => ({ 'aria-label': `Usiedli: ${formatPeople(n)}` })),
      ]);
    },

    /** Przycisk „+ Gość” z każdego widoku: ilu (od razu zaznaczone 2) i stuknięcie w stolik na planie sali. */
    async open() {
      const biggest = Math.max(1, ...tables.map((t) => t.seats));
      let party = Math.min(2, biggest);
      let rows = null;
      const tip = h('p', { class: 'pn-hint', 'aria-live': 'polite', text: 'Sprawdzam, co jest wolne…' });
      const nums = numbers(biggest, (n) => { party = n; draw(); }, () => ({}));
      const picker = createSeatPicker({
        tables, onPick: (table, slot) => sit(table, party, slot),
        getState: () => (rows ? { ...when(), rows, party, graceMin: settings.noshow_grace_min } : null),
      });
      const allRooms = roomsOf(tables);
      const name = (t) => `${t.label}${allRooms.length > 1 && !allRooms[0].tables.includes(t) ? ` (${allRooms.find((r) => r.tables.includes(t)).name})` : ''}`;

      function draw() {
        [...nums.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === party)));
        picker.redraw();
        if (!rows) return;
        const best = seatOptions(tables, rows, { ...when(), party }).filter((x) => !x.next).slice(0, 2).map((x) => name(x.table));
        tip.textContent = best.length ? `Pytają, gdzie usiąść? Najlepszy stolik: ${best.join(' albo ')}.` : `Nie ma teraz stolika na ${formatPeople(party)} bez rezerwacji w najbliższym czasie.`;
      }

      reservations.showModal('Gość bez rezerwacji', [
        h('p', { class: 'pn-label', text: 'Ilu?' }), nums,
        h('p', { class: 'pn-label', text: 'Gdzie usiedli? Kliknij stolik' }), picker.node, tip,
        more('Kilka stolików razem', () => ({ party })),
      ]);
      draw();
      try {
        rows = await api.dayReservations(todayInWarsaw());
        draw();
      } catch (err) {
        console.error('Panel: gość bez rezerwacji, wolne stoliki', err);
        tip.textContent = 'Nie udało się sprawdzić, co jest wolne. Sprawdź połączenie i spróbuj ponownie.';
      }
    },
  };
}
