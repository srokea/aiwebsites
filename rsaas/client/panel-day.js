// Widok „Rezerwacje”: dzień w jednym z trzech układów (stoliki, lista, kalendarz), tydzień jako kafelki godzin, na telefonie także plan sali,
// lista oczekujących i dodawanie rezerwacji. Składa panel-agenda.js, panel-reservation.js i panel-form.js.
import { h } from './dom.js';
import { todayInWarsaw, addDays, isoWeekday, formatLongDate, formatDayRange, formatShortDate, formatPeople, formatReservations, nowMinutes } from './format.js';
import { prettyPhone } from './phone.js';
import { minutesOf, spanOf } from './floor-plan.js';
import { hourRange, rowState, closureTouches } from './agenda.js';
import { renderDay, renderTables, renderList, renderWeek } from './panel-agenda.js';
import { daySlots } from './phone-slots.js';
import { closureOnDay } from './closure-format.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HIGHLIGHT_MS = 8000;
const TICK_MS = 60000;
const LAYOUTS = [['tables', 'Stoliki'], ['list', 'Lista'], ['calendar', 'Kalendarz']];
const LAYOUT_KEY = location.pathname.startsWith('/probny') ? 'pn-uklad-dnia-probny' : 'pn-uklad-dnia';     // wybór zostaje na tym urządzeniu; panel próbny ma swój
const savedLayout = () => { try { const v = localStorage.getItem(LAYOUT_KEY); return LAYOUTS.some(([id]) => id === v) ? v : null; } catch { return null; } };
const mondayOf = (date) => addDays(date, 1 - isoWeekday(date));

/**
 * @param {object} ctx  z panel.js: { api, body, settings, tables, v10, setHash, onStop, open, openForm, showDay(date, rows), floorSlot,
 *                      isWide(), reservations, toast, lostAccess() }
 */
export function dayView(ctx, { date: initialDate, week = false }) {
  const { api, body, settings, tables, v10, setHash, onStop, open, reservations } = ctx;
  let date = initialDate;
  let mode = week ? 'week' : 'day';     // 'day' | 'week' | 'floor' (tylko telefon; na szerokim ekranie sala jest po lewej)
  let rows = [];
  let closures = [];
  let waiting = [];
  let weekDays = null;
  let hours = null;
  let knownIds = null;                  // null = pierwsze wczytanie, bez podświetlania
  const fresh = new Map();              // id → timeout podświetlenia
  let layout = savedLayout();           // null = nikt nie wybierał: stoliki na szerokim ekranie, lista na telefonie
  let showWaiting = false;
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
  const arrow = (dir, text) => h('button', { type: 'button', class: 'pn-round', text, onclick: () => go(addDays(date, mode === 'week' ? 7 * dir : dir)) });
  const prevBtn = arrow(-1, '‹');
  const nextBtn = arrow(1, '›');
  const counters = h('p', { class: 'pn-counters' });
  // Kto odwołał i kto nie przyszedł: krótka lista w oknie, bez szukania przekreślonych bloków na osi.
  const listBtn = (status, title) => h('button', { type: 'button', class: 'pn-link', hidden: true, onclick: () => reservations.list(title, rows.filter((r) => r.status === status)) });
  const cancelledBtn = listBtn('cancelled', 'Anulowane');
  const noShowBtn = listBtn('no_show', 'Nie przyszli');
  const earlierToggle = h('button', { type: 'button', class: 'pn-link', hidden: true, onclick: () => { showEarlier = !showEarlier; render(); } });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  const closureBox = h('div');
  const waitBox = h('div');
  const modeBox = h('div', { class: 'pn-segment pn-viewmode', role: 'group', 'aria-label': 'Widok' });
  const layoutBox = h('div', { class: 'pn-segment pn-viewmode pn-layout', role: 'group', 'aria-label': 'Układ dnia' });
  const stage = h('div');

  body.replaceChildren(
    h('div', { class: 'pn-nav' }, [
      prevBtn,
      h('div', { class: 'pn-date-wrap' }, [h('h1', { class: 'pn-date', 'aria-live': 'polite' }, h('span', { class: 'pn-cal-wrap' }, [calBtn, dateInput])), todayBtn]),
      nextBtn,
    ]),
    h('div', { class: 'pn-add' }, [
      h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: '+ Rezerwacja telefoniczna', onclick: () => ctx.openForm('phone', { preset: { date: mode === 'week' ? undefined : date } }) }),
      h('button', { type: 'button', class: 'pn-btn', text: '+ Gość z ulicy', onclick: () => ctx.openForm('walk_in') }),
    ]),
    // Przełączniki zawsze w tym samym miejscu: blokady i oczekujący pojawiają się dopiero pod nimi.
    h('div', { class: 'pn-summary' }, [modeBox, layoutBox, counters, earlierToggle, noShowBtn, cancelledBtn]),
    closureBox, waitBox,
    status, stage, ctx.floorSlot,
  );

  let refreshTimer = null;
  const onRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(load, mode === 'week' ? 400 : 60); };   // seria zmian = jedno wczytanie
  const onLayout = () => { if (ctx.isWide() && mode === 'floor') mode = 'day'; render(); };
  body.addEventListener('pn-refresh', onRefresh);
  body.addEventListener('pn-layout', onLayout);
  const tick = setInterval(render, TICK_MS);       // linia „teraz”, „spóźniają się”
  onStop(() => {
    stopped = true;
    clearInterval(tick);
    clearTimeout(refreshTimer);
    body.removeEventListener('pn-refresh', onRefresh);
    body.removeEventListener('pn-layout', onLayout);
    for (const t of fresh.values()) clearTimeout(t);
  });

  function remember() { setHash({ widok: 'dzien', dzien: date, ...(mode === 'week' && { uklad: 'tydzien' }) }); }

  function setMode(next) {
    if (next === mode) return;
    const reload = (next === 'week') !== (mode === 'week');
    mode = next;
    remember();
    if (reload) { reset(); load(); } else render();
  }

  const currentLayout = () => layout ?? (ctx.isWide() ? 'tables' : 'list');

  function setLayout(next) {
    if (next === currentLayout()) return;
    layout = next;
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* tryb prywatny: wybór działa do odświeżenia */ }
    render();
  }

  function reset() { knownIds = null; weekDays = null; showEarlier = false; }

  function go(next) {
    if (next === date) return;
    date = next;
    reset();
    remember();
    load();
  }

  // ——— Wczytywanie ———

  async function load() {
    const seq = ++loadSeq;
    const first = mode === 'week' ? weekDays === null : knownIds === null;
    if (first) { rows = []; closures = []; waiting = []; stage.replaceChildren(); counters.textContent = ''; status.textContent = 'Wczytuję…'; }
    renderHead();
    try {
      hours ??= await api.openingHours();
      if (mode === 'week') {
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
    const isWeek = mode === 'week';
    const today = todayInWarsaw();
    const from = mondayOf(date);
    dateText.textContent = isWeek ? formatDayRange(from, addDays(from, 6)) : formatLongDate(date);
    dateInput.value = date;
    const current = isWeek ? today >= from && today <= addDays(from, 6) : date === today;
    todayBtn.classList.toggle('is-today', current);
    todayBtn.setAttribute('aria-label', current ? 'Dziś (pokazane)' : 'Wróć na dziś');
    prevBtn.setAttribute('aria-label', isWeek ? 'Poprzedni tydzień' : 'Poprzedni dzień');
    nextBtn.setAttribute('aria-label', isWeek ? 'Następny tydzień' : 'Następny dzień');
    const restore = keepFocus();
    modeBox.replaceChildren(...[['day', 'Dzień'], ['week', 'Tydzień'], ...(ctx.isWide() ? [] : [['floor', 'Sala']])].map(([id, label]) => h('button', {
      type: 'button', class: 'pn-btn', text: label, 'data-focus': `mode:${id}`, 'aria-pressed': String(id === mode), onclick: () => setMode(id),
    })));
    layoutBox.hidden = mode !== 'day';
    layoutBox.replaceChildren(...LAYOUTS.map(([id, label]) => h('button', {
      type: 'button', class: 'pn-btn', text: label, 'data-focus': `layout:${id}`, 'aria-pressed': String(id === currentLayout()), onclick: () => setLayout(id),
    })));
    restore();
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
    const isWeek = mode === 'week';
    ctx.floorSlot.hidden = mode !== 'floor';
    earlierToggle.hidden = true;      // włącza go drawDay, gdy coś jest schowane
    stage.hidden = mode === 'floor';
    closureBox.hidden = waitBox.hidden = isWeek;
    if (isWeek ? !weekDays : knownIds === null) return;
    renderCounters(isWeek ? weekDays.flatMap((d) => d.rows) : rows);
    if (isWeek) { drawWeek(); return; }
    renderClosures();
    renderWaiting();
    drawDay();
  }

  function renderCounters(list) {
    const active = list.filter((r) => r.status === 'confirmed');
    const noShows = list.filter((r) => r.status === 'no_show').length;
    const cancelled = list.filter((r) => r.status === 'cancelled').length;
    counters.textContent = active.length === 0
      ? 'Brak rezerwacji'
      : `${formatReservations(active.length)} · ${formatPeople(active.reduce((sum, r) => sum + r.party_size, 0))}`;
    cancelledBtn.hidden = cancelled === 0 || mode !== 'day';
    cancelledBtn.textContent = `Anulowane: ${cancelled}`;
    noShowBtn.hidden = noShows === 0 || mode !== 'day';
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
    if (currentLayout() === 'list') {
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
    const agenda = (currentLayout() === 'tables' ? renderTables : renderDay)({
      ...shared, rows: drawn, tables, range: { from, to: full.to }, hours: dayHours, closures,
      onSlot: (time, nextDay, table) => ctx.openForm('phone', { preset: { date: nextDay ? addDays(date, 1) : date, time, ...(table && { tableIds: [table.id] }) } }),
    });
    const old = stage.querySelector('.pn-ag');
    const scroll = old?.scrollLeft ?? 0;
    stage.replaceChildren(agenda);
    earlierToggle.hidden = mode !== 'day' || !(from > full.from || showEarlier);
    earlierToggle.textContent = showEarlier ? 'Schowaj wcześniejsze godziny' : `Wcześniej dziś${hidden ? `: ${formatReservations(hidden)}` : ''}`;
    agenda.scrollLeft = scroll;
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
    stage.replaceChildren(node);
    if (old) node.scrollLeft = old.scrollLeft;
    else {
      const col = node.querySelectorAll('.pn-ag-col')[isoWeekday(date) - 1];
      node.scrollLeft = Math.max(0, col.offsetLeft - 60);
    }
  }

  function showDay(day) { date = day; mode = 'day'; reset(); remember(); load(); }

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
      h('summary', { 'data-focus': 'wait' }, [h('strong', { text: `Czekają na stolik: ${waiting.length}` }), ready ? h('span', { class: 'pn-badge pn-badge-ok', text: 'jest wolny stolik' }) : null]),
      h('p', { class: 'pn-hint', text: 'Dzwonili, ale nie było miejsca. Gdy coś się zwolni, oddzwoń i kliknij „Zarezerwuj”.' }),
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
            h('button', { type: 'button', class: 'pn-link', text: 'Usuń', 'aria-label': `Usuń z oczekujących: ${w.guest_name}`, onclick: async (e) => {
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
    saved(day) { if (mode !== 'week') go(day); },
  };
}
