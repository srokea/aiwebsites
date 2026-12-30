// Plan sali z góry w panelu: kolory stanu stolików, przełączanie sal strzałkami, tryb edycji (przeciąganie, kształt, obrót)
// i wybór stolików do rezerwacji (createPlanPicker). Bez bibliotek; przeciąganie przez pointer events (palec i mysz).
// Logika bez DOM-u: floor-plan.js.

import { h } from './dom.js';
import { nowMinutes, formatShortDate } from './format.js';
import {
  SHAPES, SHAPE_LABEL, STATE_LABEL, STAGE_ASPECT, tableSize, effectiveLayout, tableStates, rotateBy, clampCenter,
  layoutPayload, minutesOf, roomsOf, DEFAULT_ROOM,
} from './floor-plan.js';
import { openTables, freeUntil, hhmm } from './phone-slots.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Mała ikona stanu (SVG), żeby stan nie zależał tylko od koloru. */
function stateIcon(state) {
  const paths = {
    reserved: ['circle:12:12:9', 'path:M12 7v5l3 2'],      // zegar
    late: ['path:M12 6v7', 'circle:12:17.5:1.2'],           // wykrzyknik
    seated: ['path:M6 12.5l4 4 8-9'],                       // ptaszek
  }[state];
  if (!paths) return null;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'pn-ft-icon');
  for (const p of paths) {
    const [kind, a, b, c] = p.split(':');
    const el = document.createElementNS(SVG_NS, kind === 'circle' ? 'circle' : 'path');
    if (kind === 'circle') {
      el.setAttribute('cx', a); el.setAttribute('cy', b); el.setAttribute('r', c);
      if (Number(c) < 2) el.setAttribute('fill', 'currentColor');
    } else {
      el.setAttribute('d', p.slice(5));
    }
    svg.append(el);
  }
  return svg;
}

const seatsText = (n) => `${n} os.`;

/** Ustawia wygląd przycisku stolika: pozycja, rozmiar, kształt, obrót. */
function placeTable(el, d, seats) {
  const { w } = tableSize(d.shape, seats);
  el.style.left = `${d.x}%`;
  el.style.top = `${d.y}%`;
  el.style.width = `${w}%`;
  el.style.aspectRatio = d.shape === 'rect' ? '3 / 2' : '1 / 1';
  el.style.setProperty('--rot', `${d.rotation}deg`);
  el.style.setProperty('--unrot', `${-d.rotation}deg`);
  el.dataset.shape = d.shape;
}

/** Jeden stolik jako przycisk. state: klucz STATE_LABEL, 'busy', 'small', 'unknown' (wybór: zajęty, za mały, nie ma jeszcze godziny) albo null (tryb edycji). sub = drugi wiersz, info = do czytnika. */
function tableButton(t, d, { state, sub, info, selected }) {
  const inner = h('span', { class: 'pn-ft-in' }, [
    state && !['free', 'busy', 'small', 'unknown'].includes(state) ? h('span', { class: 'pn-ft-badge' }, stateIcon(state)) : null,
    h('span', { class: 'pn-ft-label', text: t.label }),
    h('span', { class: 'pn-ft-seats', text: sub ?? seatsText(t.seats) }),
  ]);
  const el = h('button', {
    type: 'button', class: `pn-ft${selected ? ' is-selected' : ''}`, 'data-id': String(t.id), 'data-state': state ?? 'edit',
    'aria-label': `Stolik ${t.label}, ${formatSeats(t.seats)}${info ? `, ${info}` : ''}`,
    'aria-pressed': selected ? 'true' : 'false',
  }, inner);
  placeTable(el, d, t.seats);
  return el;
}

export function formatSeats(n) {
  const last = n % 10; const lastTwo = n % 100;
  if (n === 1) return '1 miejsce';
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'miejsca' : 'miejsc'}`;
}

/** Nagłówek sali: „‹ SALA 1 ›”. Strzałki tylko, gdy sal jest więcej niż jedna. */
function createRooms(tables, onChange) {
  let index = 0;
  const title = h('h2', { class: 'pn-room-title', 'aria-live': 'polite' });
  const arrow = (dir, label, text) => h('button', { type: 'button', class: 'pn-round', 'aria-label': label, text, onclick: () => go(index + dir) });
  const prev = arrow(-1, 'Poprzednia sala', '‹');
  const next = arrow(1, 'Następna sala', '›');
  const node = h('div', { class: 'pn-room' }, [prev, title, next]);

  function current() {
    const rooms = roomsOf(tables);
    index = Math.min(index, Math.max(0, rooms.length - 1));
    const many = rooms.length > 1;
    prev.hidden = next.hidden = !many;
    const room = rooms[index] ?? { name: DEFAULT_ROOM, tables: [] };
    title.replaceChildren(many || room.name !== DEFAULT_ROOM ? room.name : 'Sala', ...(many ? [h('small', { text: `${index + 1} z ${rooms.length}` })] : []));
    return room;
  }
  function go(to) {
    const n = roomsOf(tables).length;
    index = (to + n) % n;
    onChange();
  }
  return {
    node, current,
    lock(on) { prev.disabled = next.disabled = on; },
    /** Pokazuje salę, w której stoi ten stolik. */
    show(tableId) { const i = roomsOf(tables).findIndex((r) => r.tables.some((t) => t.id === tableId)); if (i >= 0) index = i; },
  };
}

function legend(items) {
  return h('ul', { class: 'pn-legend', 'aria-label': 'Legenda kolorów' }, items.map(([state, text]) => h('li', { class: 'pn-legend-item' }, [
    h('span', { class: 'pn-legend-sw pn-ft', 'data-state': state, 'aria-hidden': 'true' }, stateIcon(state) ? h('span', { class: 'pn-ft-badge' }, stateIcon(state)) : null),
    h('span', { text }),
  ])));
}

function stageFrame(label) {
  return h('div', { class: 'pn-stage', role: 'group', 'aria-label': label, style: `aspect-ratio: ${STAGE_ASPECT} / 1` });
}

// =====================================================================
// Stan sali: po lewej stronie na tablecie i komputerze, zakładka „Sala” na telefonie
// =====================================================================
export function createFloor({ api, tables, settings, isOwner, getRows, getDate, getToday, onTable, toast = null }) {
  const rooms = createRooms(tables, () => update());
  const stage = stageFrame('Plan sali');
  const dayText = h('p', { class: 'pn-floor-day' });
  const timeInput = h('input', { type: 'time', step: '300', class: 'pn-input pn-date-input', 'aria-label': 'Godzina, dla której pokazać stan sali' });
  const nowBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Teraz', 'aria-pressed': 'true' });
  const timeBox = h('div', { class: 'pn-floor-time' }, [timeInput, nowBtn]);
  const editBtn = h('button', { type: 'button', class: 'pn-link', text: 'Edytuj układ' });
  const saveBtn = h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: 'Zapisz' });
  const cancelBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Anuluj' });
  const editBar = h('div', { class: 'pn-actions' });
  const saveBar = h('div', { class: 'pn-actions pn-floor-save', hidden: true }, [saveBtn, cancelBtn]);     // nad planem: pod nim, przy małym ekranie, uciekały z widoku
  const elsewhere = h('div', { class: 'pn-floor-else', role: 'status', hidden: true });                       // spóźnieni w salach, których teraz nie widać
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  const menu = h('div', { class: 'pn-floor-menu' });
  const legendNow = legend([['free', 'Wolny'], ['reserved', 'Zaraz ktoś przyjdzie'], ['late', 'Spóźniają się'], ['seated', 'Siedzą']]);
  const legendThen = legend([['free', 'Wolny o tej godzinie'], ['reserved', 'Zarezerwowany']]);      // inny dzień albo godzina: nikt nie „zaraz przyjdzie”
  const legendBox = h('div', {}, [legendNow, legendThen]);
  const hint = h('p', { class: 'pn-hint' });
  const empty = h('p', { class: 'pn-empty', text: 'Nie ma jeszcze włączonych stolików.' });

  const node = h('div', { class: 'pn-floor' }, [
    rooms.node, elsewhere, saveBar,
    h('div', { class: 'pn-floor-head' }, [dayText, timeBox]),
    stage, hint, status, menu, legendBox, editBar,
  ]);

  let mode = 'now';          // 'now' | 'time'
  let timeValue = '19:00';
  let lastDate = null;
  let selectedId = null;     // tylko w trybie edycji
  let editing = false;
  let draft = null;          // Map id → { x, y, shape, rotation } w trybie edycji
  let drag = null;
  let saving = false;
  const els = new Map();     // id → przycisk stolika

  const tableById = (id) => tables.find((t) => t.id === id);
  const isLive = () => getDate() === getToday();
  const live = () => mode === 'now' && isLive();

  function syncDate() {
    const date = getDate();
    if (date === lastDate) return;
    lastDate = date;
    mode = date === getToday() ? 'now' : 'time';
  }

  const currentAt = () => (live() ? nowMinutes() : minutesOf(timeValue) ?? 0);
  const states = (list) => tableStates(list, getRows(), { at: currentAt(), live: live(), graceMin: settings.noshow_grace_min ?? 15 });

  // ——— rysowanie ———

  function renderStage() {
    els.clear();
    const room = rooms.current();
    const none = tables.length === 0;
    rooms.lock(editing);
    legendBox.hidden = editing || none;
    legendNow.hidden = !live();
    legendThen.hidden = live();
    timeBox.hidden = dayText.hidden = editing || none;
    saveBar.hidden = !editing;
    editBar.replaceChildren(...(!editing && isOwner && !none ? [editBtn] : []));
    renderElsewhere(room);
    if (none) { stage.replaceChildren(empty); hint.textContent = ''; return; }
    const layout = editing ? draft : effectiveLayout(room.tables);
    const st = editing ? null : states(room.tables);
    stage.replaceChildren(...room.tables.map((t) => {
      const s = st?.get(t.id);
      const start = s?.state === 'reserved' && s.next ? s.next.start_time : null;
      const el = tableButton(t, layout.get(t.id), {
        state: s?.state ?? null, sub: start, info: s ? `${STATE_LABEL[s.state]}${start ? ` (${start})` : ''}` : null, selected: editing && t.id === selectedId,
      });
      els.set(t.id, el);
      if (editing) attachDrag(el, t);
      else el.addEventListener('click', () => onTable(t, { state: s.state, next: s.next, rows: s.rows, live: live(), at: currentAt() }));
      return el;
    }));
    hint.textContent = editing
      ? 'Przeciągnij stolik palcem albo myszą. Stuknij go, żeby zmienić kształt albo obrócić.'
      : (isOwner && [...layout.values()].some((p) => p.auto) ? 'Stoliki ustawił program. „Edytuj układ” pozwala rozstawić je tak, jak stoją naprawdę.' : '');
  }

  /** Spóźnieni w innych salach: „Ogródek: spóźnia się stolik 9”. Kliknięcie pokazuje tę salę. */
  function renderElsewhere(room) {
    const lines = editing || !live() ? [] : roomsOf(tables).filter((r) => r.name !== room.name).flatMap((r) => {
      const st = states(r.tables);
      const late = r.tables.filter((t) => st.get(t.id)?.state === 'late');
      return late.length ? [{ id: late[0].id, text: `${r.name}: ${late.length === 1 ? 'spóźnia się stolik' : 'spóźniają się stoliki'} ${late.map((t) => t.label).join(', ')}` }] : [];
    });
    const key = lines.map((l) => l.text).join('|');
    if (elsewhere.dataset.key === key) return;       // bez zmian nie ruszamy, żeby nie zgubić fokusu
    elsewhere.dataset.key = key;
    elsewhere.hidden = !lines.length;
    elsewhere.replaceChildren(...lines.map((l) => h('button', { type: 'button', class: 'pn-floor-late', onclick: () => { rooms.show(l.id); update(); els.get(l.id)?.focus({ preventScroll: true }); } }, [l.text, h('span', { 'aria-hidden': 'true', text: ' ›' })])));
  }

  function markSelected() {
    for (const [id, el] of els) {
      const on = id === selectedId;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function renderMenu() {
    if (!editing || selectedId === null) { menu.replaceChildren(); return; }
    const t = tableById(selectedId);
    const d = draft.get(selectedId);
    menu.replaceChildren(h('div', { class: 'pn-form' }, [
      h('h2', { class: 'pn-form-title', text: `Stolik ${t.label}` }),
      h('div', { class: 'pn-segment', role: 'group', 'aria-label': 'Kształt' }, SHAPES.map((s) => h('button', {
        type: 'button', class: 'pn-btn', text: SHAPE_LABEL[s], 'aria-pressed': d.shape === s ? 'true' : 'false',
        onclick: () => { d.shape = s; reclamp(t, d); applyOne(t.id); renderMenu(); },
      }))),
      h('div', { class: 'pn-segment', role: 'group', 'aria-label': 'Obrót' }, [
        h('button', { type: 'button', class: 'pn-btn', text: 'Obróć w lewo', onclick: () => { d.rotation = rotateBy(d.rotation, -1); applyOne(t.id); renderMenu(); } }),
        h('button', { type: 'button', class: 'pn-btn', text: 'Obróć w prawo', onclick: () => { d.rotation = rotateBy(d.rotation, 1); applyOne(t.id); renderMenu(); } }),
        h('span', { class: 'pn-meta', text: `Obrót: ${d.rotation}°` }),
      ]),
    ]));
  }

  function reclamp(t, d) { Object.assign(d, clampCenter(d.x, d.y, d.shape, t.seats)); }
  function applyOne(id) {
    const t = tableById(id);
    const el = els.get(id);
    if (el) placeTable(el, draft.get(id), t.seats);
  }

  // ——— przeciąganie ———

  function attachDrag(el, t) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button > 0) return;
      selectedId = t.id;
      markSelected();
      renderMenu();
      const rect = stage.getBoundingClientRect();
      const d = draft.get(t.id);
      drag = {
        id: t.id, pointerId: e.pointerId, rect, x0: e.clientX, y0: e.clientY,
        offX: e.clientX - (rect.left + (d.x / 100) * rect.width),
        offY: e.clientY - (rect.top + (d.y / 100) * rect.height),
      };
      el.setPointerCapture?.(e.pointerId);
      el.classList.add('is-dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || drag.pointerId !== e.pointerId || drag.id !== t.id) return;
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) drag.moved = true;      // drgnięcie palca to jeszcze nie przeciąganie
      const d = draft.get(t.id);
      const x = ((e.clientX - drag.offX - drag.rect.left) / drag.rect.width) * 100;
      const y = ((e.clientY - drag.offY - drag.rect.top) / drag.rect.height) * 100;
      Object.assign(d, clampCenter(x, y, d.shape, t.seats));
      d.auto = false;
      applyOne(t.id);
    });
    const end = (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (!drag.moved) menu.scrollIntoView({ block: 'nearest' });      // stuknięcie, nie przeciąganie: pokaż kształt i obrót, choćby były pod krawędzią ekranu
      drag = null;
      el.classList.remove('is-dragging');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 5 : 1;
      const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] ?? 0;
      const dy = { ArrowUp: -step, ArrowDown: step }[e.key] ?? 0;
      if (!dx && !dy) return;
      e.preventDefault();
      const d = draft.get(t.id);
      Object.assign(d, clampCenter(d.x + dx, d.y + dy, d.shape, t.seats));
      applyOne(t.id);
    });
  }

  // ——— edycja ———

  function startEdit() {
    editing = true;
    selectedId = null;
    status.textContent = '';
    draft = new Map([...effectiveLayout(rooms.current().tables)].map(([id, d]) => [id, { ...d }]));
    update(true);
  }

  function stopEdit() {
    editing = false;
    drag = null;
    draft = null;
    selectedId = null;
    update(true);
  }

  async function save() {
    if (saving) return;
    saving = true;
    saveBtn.disabled = true;
    status.textContent = 'Zapisuję…';
    try {
      const res = await api.setTableLayout(layoutPayload(draft));
      if (!res?.ok) {
        status.textContent = res?.message ?? 'Nie udało się zapisać układu.';
        return;
      }
      for (const row of res.tables ?? []) {
        const t = tableById(row.id);
        if (t) Object.assign(t, { pos_x: row.pos_x, pos_y: row.pos_y, shape: row.shape, rotation: row.rotation });
      }
      stopEdit();
      status.textContent = toast ? '' : 'Zapisano układ sali.';
      toast?.('Zapisano układ sali.');
    } catch (err) {
      console.error('Panel: zapis układu sali', err);
      status.textContent = err?.code === '42501' || /owner_only|forbidden/.test(String(err?.message))
        ? 'Układ sali może zmieniać tylko właściciel.'
        : 'Nie udało się zapisać układu. Sprawdź połączenie i spróbuj ponownie. (Jeśli to się powtarza, baza może czekać na aktualizację.)';
    } finally {
      saving = false;
      saveBtn.disabled = false;
    }
  }

  // ——— odświeżanie ———

  function update(force = false) {
    syncDate();
    if (editing && !force) return;     // nie ruszamy planu, gdy ktoś go przestawia
    if (document.activeElement !== timeInput) timeInput.value = live() ? hhmm(nowMinutes()) : timeValue;
    const free = tables.length ? [...states(tables).values()].filter((s) => s.state === 'free').length : 0;
    dayText.replaceChildren(isLive() ? 'Dziś' : formatShortDate(getDate()), h('small', { text: `wolne stoliki: ${free}` }));      // ze wszystkich sal razem
    nowBtn.hidden = !isLive();
    nowBtn.setAttribute('aria-pressed', String(live()));
    renderStage();
    renderMenu();
  }

  timeInput.addEventListener('change', () => {
    if (/^\d{2}:\d{2}$/.test(timeInput.value)) { timeValue = timeInput.value; mode = 'time'; update(); }
  });
  nowBtn.addEventListener('click', () => { mode = 'now'; update(); });
  editBtn.addEventListener('click', startEdit);
  cancelBtn.addEventListener('click', () => { status.textContent = ''; stopEdit(); });
  saveBtn.addEventListener('click', save);

  return { node, update: () => update(), dispose() { drag = null; } };
}

// =====================================================================
// Wybór stolika (albo kilku zsuniętych) do rezerwacji
// =====================================================================
/**
 * getState() → { rows, start, duration, party, ignoreId, showUntil } albo null, gdy termin jeszcze nieznany (wtedy bez kolorów).
 * multi: czy wolno zsunąć kilka stolików (baza od migracji 0010).
 * showUntil: pod wolnym stolikiem pisze, do której jest wolny (gość z ulicy, przesiadka).
 */
export function createPlanPicker({ tables, getState, onChange, multi = true }) {
  const rooms = createRooms(tables, () => draw());
  const stage = stageFrame('Plan sali: wybierz stolik');
  const node = h('div', { class: 'pn-picker' }, [
    rooms.node, stage, legend([['free', 'Wolny o tej godzinie'], ...(multi ? [['small', 'Wolny, ale za mały (można zsunąć)']] : []), ['busy', 'Zajęty']]),
  ]);
  let ids = [];

  function toggle(t, party) {
    if (ids.includes(t.id)) ids = ids.filter((id) => id !== t.id);
    else if (!multi || !party || t.seats >= party) ids = [t.id];        // mieści się cała grupa: jeden stolik zamiast poprzedniego
    else if (ids.length < 8) ids = [...ids, t.id];            // za mały: dostawiamy
    onChange(ids);
    draw();
  }

  function draw() {
    const room = rooms.current();
    if (!tables.length) { stage.replaceChildren(h('p', { class: 'pn-empty', text: 'Brak stolików.' })); return; }
    const s = getState();
    const open = s ? new Set(openTables(tables, s.rows, s).map((t) => t.id)) : null;
    const layout = effectiveLayout(room.tables);
    const hadFocus = stage.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    stage.replaceChildren(...room.tables.map((t) => {
      const busy = open !== null && !open.has(t.id);
      const small = !busy && multi && Boolean(s?.party) && t.seats < s.party && !ids.includes(t.id);
      const until = !busy && s?.showUntil ? freeUntil(t, s.rows, s.start) : null;
      const el = tableButton(t, layout.get(t.id), {
        state: !s ? 'unknown' : busy ? 'busy' : small ? 'small' : 'free', sub: busy ? 'zajęty' : until ? `do ${until}` : null,
        info: !s ? null : busy ? 'zajęty' : `${until ? `wolny do ${until}` : 'wolny'}${small ? ', za mały dla tej grupy, można zsunąć z innym' : ''}`, selected: ids.includes(t.id),
      });
      el.disabled = busy && !ids.includes(t.id);
      el.addEventListener('click', () => toggle(t, s?.party));
      return el;
    }));
    if (hadFocus) stage.querySelector(`[data-id="${hadFocus}"]`)?.focus();
  }
  draw();
  return {
    node,
    get ids() { return ids; },
    set(next) { ids = [...next]; if (ids.length) rooms.show(ids[0]); draw(); },
    redraw: draw,
  };
}
