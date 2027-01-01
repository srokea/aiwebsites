// „+ Gość”: ktoś wszedł bez rezerwacji. Nie pytamy, na ile, bo nikt tego nie wie, ani nie zakładamy, że to obsługa wybiera stolik:
// pokazujemy salę, a stuknięcie w stolik, przy którym usiedli, kończy sprawę. Wpisywanie jest dobrowolne, zysk jest taki,
// że strona nie odda zajętego stolika komuś innemu.
import { h } from './dom.js';
import { formatPeople, nowMinutes, todayInWarsaw } from './format.js';
import { createSeatPicker } from './panel-floor.js';
import { roomsOf, soonMin } from './floor-plan.js';
import { seatSlot, seatOptions } from './phone-slots.js';

const MAX_BUTTONS = 8;
/** Tyle osób przyjmuje baza w jednej rezerwacji. */
const MAX_PARTY = 50;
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
    toast(res?.ok ? `Stolik ${table.label} · ${formatPeople(party)}${next ? `. O ${next} jest tu rezerwacja.` : ''}` : res?.error === 'table_taken' ? 'Ten stolik jest już zajęty.' : 'Nie udało się. Sprawdź połączenie i spróbuj ponownie.', !res?.ok, res?.ok ? undo : null);
    changed();
  }

  const numbers = (count, onPick, attrs) => h('div', { class: 'pn-seat-nums', role: 'group', 'aria-label': 'Ilu gości' }, Array.from({ length: Math.min(count, MAX_BUTTONS) }, (_, i) => h('button', { type: 'button', class: 'pn-btn', text: String(i + 1), ...attrs(i + 1), onclick: () => onPick(i + 1) })));
  /** Przycisk „8+” dokładany do liczb i pole na dokładną liczbę. onCount(liczba albo null, gdy jeszcze nic sensownego nie wpisano). */
  function bigGroup(nums, max, onCount) {
    const input = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: String(MAX_BUTTONS + 1), max: String(max), placeholder: `np. ${Math.min(max, 12)}`, 'aria-label': 'Ile osób' });
    const row = h('div', { class: 'pn-seat-more', hidden: true }, [h('span', { class: 'pn-label', text: 'Ile osób?' }), input]);
    const value = () => { const n = Number(input.value); return Number.isInteger(n) && n >= 1 && n <= max ? n : null; };
    const btn = h('button', { type: 'button', class: 'pn-btn', text: `${MAX_BUTTONS}+`, 'aria-label': `Więcej niż ${MAX_BUTTONS} osób, wpisz ile`, onclick: () => { row.hidden = false; onCount(value()); input.focus(); } });
    input.addEventListener('input', () => onCount(value()));
    nums.append(btn);
    return { row, btn, input, value };
  }
  const more = (text, preset) => h('button', { type: 'button', class: 'pn-link', text, onclick: () => { reservations.close(); openForm('walk_in', { preset: preset() }); } });

  return {
    /** W oknie wolnego stolika: „Ilu gości?” i gotowe. null, gdy nikogo nie da się tu teraz posadzić. */
    forTable(table, rows) {
      const slot = seatSlot(table, rows, when());
      if (!slot) return null;
      const nums = numbers(table.seats, (n) => sit(table, n, slot), (n) => ({ 'aria-label': `Usiedli: ${formatPeople(n)}` }));
      let big = null;
      if (table.seats > MAX_BUTTONS) {
        const ok = h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: 'Posadź', disabled: true, onclick: () => sit(table, big.value(), slot) });
        big = bigGroup(nums, table.seats, (n) => { ok.disabled = n === null; });
        big.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ok.disabled) ok.click(); });
        big.row.append(ok);
      }
      return h('div', { class: 'pn-seat' }, [
        h('p', { class: 'pn-label', text: 'Ktoś tu usiadł? Ilu gości:' }),
        slot.next ? h('p', { class: 'pn-seat-warn', text: `O ${slot.next} jest tu rezerwacja. Uprzedź gości.` }) : null,
        nums, big?.row,
      ]);
    },

    /** Przycisk „+ Gość” z każdego widoku: ilu (od razu zaznaczone 2) i stuknięcie w stolik na planie sali. */
    async open() {
      const biggest = Math.max(1, ...tables.map((t) => t.seats));
      let party = Math.min(2, biggest);      // null: wybrane „8+”, ale liczba jeszcze niewpisana
      let typed = false;
      let rows = null;
      const tip = h('p', { class: 'pn-hint', 'aria-live': 'polite', text: 'Sprawdzam, co jest wolne…' });
      const nums = numbers(MAX_BUTTONS, (n) => { party = n; typed = false; big.row.hidden = true; draw(); }, () => ({}));
      const big = bigGroup(nums, MAX_PARTY, (n) => { party = n; typed = true; draw(); });
      // Grupa większa niż każdy stolik: formularz z planem, na którym zaznacza się kilka stolików.
      const joinBtn = h('button', { type: 'button', class: 'pn-btn pn-btn-primary', hidden: true, onclick: () => { reservations.close(); openForm('walk_in', { preset: { party } }); } });
      const picker = createSeatPicker({
        tables, onPick: (table, slot) => sit(table, party, slot),
        getState: () => (rows && party ? { ...when(), rows, party, graceMin: settings.noshow_grace_min } : null),
      });
      const allRooms = roomsOf(tables);
      const name = (t) => `${t.label}${allRooms.length > 1 && !allRooms[0].tables.includes(t) ? ` (${allRooms.find((r) => r.tables.includes(t)).name})` : ''}`;

      const where = h('p', { class: 'pn-label', text: 'Gdzie usiedli? Kliknij stolik' });
      const several = more('Kilka stolików razem', () => ({ party: party ?? undefined }));

      function draw() {
        [...nums.children].forEach((b, i) => b.setAttribute('aria-pressed', String(b === big.btn ? typed : !typed && i + 1 === party)));
        const tooBig = party !== null && party > biggest;
        where.hidden = picker.node.hidden = several.hidden = tooBig;
        joinBtn.hidden = !tooBig;
        if (tooBig) {
          joinBtn.textContent = `Wybierz stoliki dla ${party} osób`;
          tip.textContent = `Największy stolik ma ${biggest} miejsc, więc trzeba połączyć kilka.`;
          return;
        }
        picker.redraw();
        if (party === null) { tip.textContent = `Wpisz liczbę osób, najwyżej ${MAX_PARTY}.`; return; }
        if (!rows) return;
        const best = seatOptions(tables, rows, { ...when(), party }).filter((x) => !x.next).slice(0, 2).map((x) => name(x.table));
        tip.textContent = best.length ? `Pytają, gdzie usiąść? Najlepszy stolik: ${best.join(' albo ')}.` : `Nie ma teraz stolika na ${formatPeople(party)} bez rezerwacji w najbliższym czasie.`;
      }

      reservations.showModal('Gość bez rezerwacji', [
        h('p', { class: 'pn-label', text: 'Ilu?' }), nums, big.row,
        where, picker.node, tip, joinBtn, several,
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
