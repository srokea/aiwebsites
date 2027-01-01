// Widok „Rezerwacje”: dzień jako siatka (stoliki × godziny), lista albo plan sali, tydzień jako kafelki godzin,
// lista oczekujących i dodawanie rezerwacji. Składa panel-agenda.js, panel-reservation.js i panel-form.js.
import { h } from './dom.js';
import { todayInWarsaw, addDays, isoWeekday, formatLongDate, formatDayRange, formatShortDate, formatPeople, formatReservations, nowMinutes } from './format.js';
import { prettyPhone } from './phone.js';
import { minutesOf, spanOf } from './floor-plan.js';
import { hourRange, rowState, closureTouches } from './agenda.js';
import { renderTables, renderList, renderWeek } from './panel-agenda.js';
import { DAY_VIEWS } from './panel-nav.js';
import { dayNumbers, kpis } from './panel-home.js';
import { icon } from './icons.js';
import { daySlots } from './phone-slots.js';
import { closureOnDay } from './closure-format.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HIGHLIGHT_MS = 8000;
const TICK_MS = 60000;
const VIEW_KEY = location.pathname.startsWith('/probny') ? 'pn-widok-dnia-probny' : 'pn-widok-dnia';     // wybór zostaje na tym urządzeniu; panel próbny ma swój
export const isDayView = (v) => DAY_VIEWS.some(([id]) => id === v);
const savedView = () => { try { const v = localStorage.getItem(VIEW_KEY); return isDayView(v) ? v : null; } catch { return null; } };
const mondayOf = (date) => addDays(date, 1 - isoWeekday(date));

/**
 * @param {object} ctx  z panel.js: { api, body, settings, tables, v10, setHash, onStop, open, openForm, showDay(date, rows), floor,
 *                      isWide(), onView(view), reservations, toast, lostAccess() }
 * view: 'siatka' | 'lista' | 'plan' | 'tydzien'; bez niego ostatnio wybrany (pierwszy raz: siatka, na telefonie lista).
 */
export function dayView(ctx, { date: initialDate, view: initialView = null, waiting: openWaiting = false }) {
  const { api, body, settings, tables, v10, setHash, onStop, open, reservations } = ctx;
  let date = initialDate;
  let view = initialView ?? savedView() ?? (ctx.isWide() ? 'siatka' : 'lista');
  const isWeek = () => view === 'tydzien';
  let rows = [];
  let closures = [];
  let waiting = [];
  let weekDays = null;
  let hours = null;
  let knownIds = null;                  // null = pierwsze wczytanie, bez podświetlania
  const fresh = new Map();              // id → timeout podświetlenia
  let showWaiting = openWaiting;
  const openedGroups = new Set();
  let showEarlier = false;
  let loadSeq = 0;
  let stopped = false;

  const dateText = h('span');
  const todayBtn = h('button', { type: 'button', class: 'pn-date-today', text: 'dziś', onclick: () => go(todayInWarsaw()) });
  const dateInput = h('input', { type: 'date', class: 'pn-date-picker', tabindex: '-1', 'aria-hidden': 'true' });
  // Cały napis z datą + ikona to jeden przycisk otwierający kalendarz.
  const calBtn = h('button', { type: 'button', class: 'pn-cal', title: 'Wybierz dzień z kalendarza' }, [dateText]);
  calBtn.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>');
  calBtn.addEventListener('click', () => {
    try { dateInput.showPicker(); } catch { dateInput.focus(); dateInput.click(); }
  });
  dateInput.addEventListener('change', () => { if (DATE_RE.test(dateInput.value)) go(dateInput.value); });
  const arrow = (dir, text) => h('button', { type: 'button', class: 'pn-round', text, onclick: () => go(addDays(date, isWeek() ? 7 * dir : dir)) });
  const prevBtn = arrow(-1, '‹');
  const nextBtn = arrow(1, '›');
  const numbers = h('div', { class: 'pn-day-kpis' });
  // Kto odwołał i kto nie przyszedł: krótka lista w oknie, bez szukania przekreślonych bloków na osi.
  const listBtn = (status, title) => h('button', { type: 'button', class: 'pn-link', hidden: true, onclick: () => reservations.list(title, rows.filter((r) => r.status === status)) });
  const cancelledBtn = listBtn('cancelled', 'Anulowane');
  const noShowBtn = listBtn('no_show', 'Nie przyszli');
  const earlierToggle = h('button', { type: 'button', class: 'pn-link', hidden: true, onclick: () => { showEarlier = !showEarlier; render(); } });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  const closureBox = h('div');
  const waitBox = h('div');
  const viewBox = h('div', { class: 'pn-pills pn-views', role: 'group', 'aria-label': 'Widok' }, DAY_VIEWS.map(([id, label]) => h('button', {
    type: 'button', class: 'pn-pill', text: label, 'data-view': id, onclick: () => setView(id),
  })));
  const printBtn = h('button', { type: 'button', class: 'pn-link', hidden: true, onclick: () => window.print() }, [icon('print', 18), 'Drukuj listę']);
  const stage = h('div');

  body.replaceChildren(
    h('div', { class: 'pn-dayhead' }, [
      viewBox,
      h('div', { class: 'pn-nav' }, [
        prevBtn,
        h('div', { class: 'pn-date-wrap' }, [h('h2', { class: 'pn-date', 'aria-live': 'polite' }, h('span', { class: 'pn-cal-wrap' }, [calBtn, dateInput])), todayBtn]),
        nextBtn,
      ]),
      numbers,
    ]),
    closureBox, waitBox, status,
    earlierToggle, stage, ctx.floor,
    h('div', { class: 'pn-foot' }, [noShowBtn, cancelledBtn, printBtn]),
  );

  let refreshTimer = null;
  const onRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(load, isWeek() ? 400 : 60); };   // seria zmian = jedno wczytanie
  body.addEventListener('pn-refresh', onRefresh);
  const tick = setInterval(render, TICK_MS);       // linia „teraz”, „spóźniają się”
  onStop(() => {
    stopped = true;
    clearInterval(tick);
    clearTimeout(refreshTimer);
    body.removeEventListener('pn-refresh', onRefresh);
    for (const t of fresh.values()) clearTimeout(t);
  });

  function remember() { setHash({ widok: 'dzien', dzien: date, uklad: view }); ctx.onView(view); }

  function setView(next) {
    if (next === view || !ctx.leaveFloor()) return;
    const reload = (next === 'tydzien') !== isWeek();
    view = next;
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* tryb prywatny: wybór działa do odświeżenia */ }
    remember();
    if (reload) { reset(); load(); } else render();
  }

  function reset() { knownIds = null; weekDays = null; showEarlier = false; }

  function go(next) {
    if (next === date || !ctx.leaveFloor()) return;
    date = next;
    reset();
    remember();
    load();
  }

  // ——— Wczytywanie ———

  async function load() {
    const seq = ++loadSeq;
    const first = isWeek() ? weekDays === null : knownIds === null;
    if (first) { rows = []; closures = []; waiting = []; stage.replaceChildren(); numbers.replaceChildren(); status.textContent = 'Wczytuję…'; }
    renderHead();
    try {
      hours ??= await api.openingHours();
      if (isWeek()) {
        const from = mondayOf(date);
        const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
        const [all, ...perDay] = await Promise.all([api.closures(), ...days.map((d) => api.dayReservations(d))]);
        if (seq !== loadSeq || stopped) return;
        weekDays = days.map((d, i) => ({ date: d, rows: perDay[i], hours: hoursOf(d), closures: all.filter((c) => closureTouches(c, d)) }));
        ctx.showDay(null);
      } else {
        const [data, dayClosures, wait] = await Promise.all([api.dayReservations(date), api.closures(date), v10 ? api.waitlist(date) : []]);
        if (seq !== loadSeq || stopped) return;
        if (knownIds !== null) {
          for (const r of data) {
            if (!knownIds.has(r.id) && !fresh.has(r.id)) fresh.set(r.id, setTimeout(() => { fresh.delete(r.id); render(); }, HIGHLIGHT_MS));
          }
        }
        knownIds = new Set(data.map((r) => r.id));
        rows = data; closures = dayClosures; waiting = wait;
        ctx.showDay(date, rows);
      }
    } catch (err) {
      if (seq !== loadSeq || stopped) return;
      console.error('Panel: wczytanie rezerwacji', err);
      if (err?.code === '42501') { ctx.lostAccess(); return; }
      status.textContent = 'Nie udało się wczytać rezerwacji. Sprawdź połączenie i odśwież.';
      return;
    }
    status.textContent = '';
    render();
  }

  const hoursOf = (d) => hours.find((x) => x.weekday === isoWeekday(d)) ?? null;
  const stateOf = (r) => rowState(r, { graceMin: settings.noshow_grace_min });

  // ——— Rysowanie ———

  function renderHead() {
    const week = isWeek();
    const today = todayInWarsaw();
    const from = mondayOf(date);
    dateText.textContent = week ? formatDayRange(from, addDays(from, 6)) : formatLongDate(date);
    dateInput.value = date;
    todayBtn.hidden = week ? today >= from && today <= addDays(from, 6) : date === today;
    todayBtn.setAttribute('aria-label', 'Wróć na dziś');
    prevBtn.setAttribute('aria-label', week ? 'Poprzedni tydzień' : 'Poprzedni dzień');
    nextBtn.setAttribute('aria-label', week ? 'Następny tydzień' : 'Następny dzień');
    for (const b of viewBox.children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  }

  /** Rysujemy od nowa co minutę i przy każdej zmianie: fokus wraca na ten sam przycisk, a nie na początek strony. */
  function keepFocus() {
    const el = body.contains(document.activeElement) ? document.activeElement : null;
    const key = ['focus', 'id'].find((k) => el?.dataset[k]);
    const selector = key && `[data-${key}="${CSS.escape(el.dataset[key])}"]`;
    return () => { if (selector && !el.isConnected) body.querySelector(selector)?.focus({ preventScroll: true }); };
  }

  function render() {
    if (stopped) return;
    const restore = keepFocus();
    draw();
    restore();
  }

  function draw() {
    renderHead();
    const week = isWeek();
    const plan = view === 'plan';
    ctx.floor.hidden = !plan;
    stage.hidden = plan;
    earlierToggle.hidden = true;      // włącza go drawDay, gdy coś jest schowane
    closureBox.hidden = week;
    waitBox.hidden = week || plan;
    printBtn.hidden = view !== 'lista';
    if (week ? !weekDays : knownIds === null) return;
    renderNumbers(week ? weekDays.flatMap((d) => d.rows) : rows);
    if (week) { drawWeek(); return; }
    renderClosures();
    renderWaiting();
    if (!plan) drawDay();
  }

  function renderNumbers(list) {
    const noShows = list.filter((r) => r.status === 'no_show').length;
    const cancelled = list.filter((r) => r.status === 'cancelled').length;
    const now = !isWeek() && date === todayInWarsaw() ? nowMinutes() : null;
    numbers.replaceChildren(kpis(dayNumbers(list, tables, { now, graceMin: settings.noshow_grace_min })));
    cancelledBtn.hidden = cancelled === 0 || isWeek();
    cancelledBtn.textContent = `Anulowane: ${cancelled}`;
    noShowBtn.hidden = noShows === 0 || isWeek();
    noShowBtn.textContent = `Nie przyszli: ${noShows}`;
  }

  function drawDay() {
    const visible = rows.filter((r) => r.status !== 'cancelled');
    const dayHours = hoursOf(date);
    const full = hourRange(dayHours ? [dayHours] : [], visible);
    if (!full) {
      stage.replaceChildren(h('p', { class: 'pn-empty', text: 'Tego dnia zamknięte i nie ma rezerwacji.' }));
      return;
    }
    const today = date === todayInWarsaw();
    const now = today ? nowMinutes() : null;
    const shared = { date, now, stateOf, isNew: (r) => fresh.has(r.id), onOpen: reservations.show };
    if (view === 'lista') {
      stage.replaceChildren(visible.length
        ? renderList({ ...shared, rows: visible, quick: reservations.quick, opened: openedGroups })
        : h('p', { class: 'pn-empty', text: 'Tego dnia nie ma jeszcze rezerwacji.' }));
      return;
    }
    // Dziś kalendarz zaczyna się godzinę przed „teraz”: nikt nie musi co chwilę przewijać popołudnia.
    let from = full.from;
    if (today && !showEarlier && now < full.to * 60) {
      const alive = visible.filter((r) => ['planned', 'late', 'seated'].includes(stateOf(r))).map((r) => Math.floor(spanOf(r).start / 60));
      from = Math.max(full.from, Math.min(Math.floor(now / 60) - 1, full.to - 3, ...alive));
    }
    const drawn = visible.filter((r) => spanOf(r).start >= from * 60);      // wcześniejsze są już zakończone
    const hidden = visible.length - drawn.length;
    const agenda = renderTables({
      ...shared, rows: drawn, tables, range: { from, to: full.to }, hours: dayHours, closures,
      onSlot: (time, nextDay, table) => ctx.openForm('phone', { preset: { date: nextDay ? addDays(date, 1) : date, time, ...(table && { tableIds: [table.id] }) } }),
    });
    const old = stage.querySelector('.pn-ag');
    const scroll = old?.scrollLeft ?? 0;
    stage.replaceChildren(agenda);
    earlierToggle.hidden = !(from > full.from || showEarlier);
    earlierToggle.textContent = showEarlier ? 'Schowaj wcześniejsze godziny' : `Wcześniej dziś${hidden ? `: ${formatReservations(hidden)}` : ''}`;
    agenda.querySelector('.pn-ag').scrollLeft = scroll;
  }

  function drawWeek() {
    const active = weekDays.flatMap((d) => d.rows).filter((r) => r.status === 'confirmed');
    const range = hourRange(hours, active);
    if (!range) { stage.replaceChildren(h('p', { class: 'pn-empty', text: 'Nie ma ustawionych godzin otwarcia.' })); return; }
    const old = stage.querySelector('.pn-ag');
    const node = renderWeek({
      days: weekDays, range, today: todayInWarsaw(), now: nowMinutes(), seats: tables.reduce((sum, t) => sum + t.seats, 0),
      onDay: showDay,
      onTile: (day, tile) => (tile.rows.length === 1
        ? reservations.show(tile.rows[0])
        : reservations.list(`${formatShortDate(day)}, godzina ${tile.hour % 24}`, tile.rows,
          h('div', { class: 'pn-actions' }, h('button', { type: 'button', class: 'pn-btn', text: 'Pokaż cały dzień', onclick: () => { reservations.close(); showDay(day); } })))),
    });
    stage.replaceChildren(h('p', { class: 'pn-hint pn-week-hint', text: 'Ile osób przychodzi o której godzinie. Im ciemniejsze pole, tym większy ruch. Kliknij pole, żeby zobaczyć, kto to, albo dzień u góry, żeby go otworzyć.' }), node);
    if (old) node.scrollLeft = old.scrollLeft;
    else {
      const col = node.querySelectorAll('.pn-ag-col')[isoWeekday(date) - 1];
      node.scrollLeft = Math.max(0, col.offsetLeft - 60);
    }
  }

  function showDay(day) { date = day; view = savedView() ?? 'lista'; if (isWeek()) view = ctx.isWide() ? 'siatka' : 'lista'; reset(); remember(); load(); }

  function renderClosures() {
    closureBox.replaceChildren(...closures.map((c) => h('div', { class: 'pn-closure pn-closure-day' }, [
      h('p', {}, [h('strong', { text: `Zablokowane: ${closureOnDay(c, date)}` }), c.reason ? h('span', { class: 'pn-meta', text: c.reason }) : null]),
      h('button', { type: 'button', class: 'pn-link', text: 'Zmień', 'aria-label': 'Zarządzaj blokadami', onclick: () => open('blokady') }),
    ])));
  }

  // ——— Lista oczekujących ———

  /** Co można zaproponować: „19:00” (gdy ta godzina się zwolniła), pierwsza wolna przy braku życzenia, albo null. */
  function offer(w) {
    const duration = settings.default_duration_min;
    const notBefore = date === todayInWarsaw() ? nowMinutes() : 0;
    const together = w.party_size > Math.max(0, ...tables.map((t) => t.seats));       // grupa na zsunięte stoliki
    if (w.time) return daySlots(tables, rows, { opens_min: minutesOf(w.time), closes_min: minutesOf(w.time) + duration }, { duration, party: w.party_size, notBefore, together })[0]?.free ? w.time : null;
    return daySlots(tables, rows, hoursOf(date), { duration, party: w.party_size, notBefore, together }).find((s) => s.free)?.time ?? null;
  }

  function renderWaiting() {
    if (!waiting.length) { waitBox.replaceChildren(); return; }
    const offers = new Map(waiting.map((w) => [w.id, offer(w)]));
    const ready = [...offers.values()].filter(Boolean).length;
    // Zwinięte do jednej linii, żeby nie spychać rezerwacji; zielony znaczek mówi, że jest komu oddzwonić.
    waitBox.replaceChildren(h('details', { class: 'pn-closure pn-wait', open: showWaiting, ontoggle: (e) => { showWaiting = e.currentTarget.open; } }, [
      h('summary', { 'data-focus': 'wait' }, [h('strong', { text: `Lista rezerwowa: ${waiting.length}` }), ready ? h('span', { class: 'pn-badge pn-badge-ok', text: `oddzwoń do ${ready}` }) : null]),
      h('p', { class: 'pn-hint', text: 'Te osoby chciały stolik, ale wszystko było zajęte. Na zielono: miejsce już się zwolniło, zadzwoń i kliknij „Zarezerwuj”.' }),
      h('ul', { class: 'pn-lines' }, waiting.map((w) => {
        const time = offers.get(w.id);
        return h('li', { class: `pn-wait-row${time ? ' is-free' : ''}` }, [
          h('div', {}, [
            h('p', {}, [h('strong', { text: w.guest_name }), ` · ${formatPeople(w.party_size)}${w.time ? ` · na ${w.time}` : ''}`]),
            w.note ? h('p', { class: 'pn-meta', text: w.note }) : null,
            h('p', { class: 'pn-contact' }, [w.guest_phone ? h('a', { class: 'pn-phone', href: `tel:${w.guest_phone}`, text: prettyPhone(w.guest_phone) }) : null, h('span', { class: `pn-badge ${time ? 'pn-badge-ok' : 'pn-badge-muted'}`, text: time ? `${time} jest wolna, zadzwoń` : 'na razie brak miejsca' })]),
          ]),
          h('div', { class: 'pn-actions' }, [
            h('button', { type: 'button', class: 'pn-btn', text: time ? 'Zarezerwuj' : 'Inna godzina', onclick: () => ctx.openForm('phone', { preset: { date, time: time ?? w.time ?? '', party: w.party_size, name: w.guest_name, phone: w.guest_phone ?? '', comment: w.note ?? '', waitId: w.id } }) }),
            h('button', { type: 'button', class: 'pn-link', text: 'Usuń', 'aria-label': `Usuń z listy rezerwowej: ${w.guest_name}`, onclick: async (e) => {
              e.currentTarget.disabled = true;
              try { await api.waitlistRemove(w.id); } catch (err) { console.error('Panel: oczekujący', err); ctx.toast('Nie udało się usunąć.', true); }
              load();
            } }),
          ]),
        ]);
      })),
    ]));
  }

  remember();
  load();
  return {
    /** Zapisano rezerwację na ten dzień: pokaż go (w tygodniu zostajemy, gdzie byliśmy). */
    saved(day) { if (!isWeek()) go(day); },
    setView,
  };
}
