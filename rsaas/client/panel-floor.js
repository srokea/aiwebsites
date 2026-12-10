// Plan sali z góry w panelu: kolory stanu stolików, szczegóły po stuknięciu, tryb edycji (przeciąganie, kształt, obrót)
// i wybór stolika na planie przy „+ Gość z ulicy”. Bez bibliotek; przeciąganie przez pointer events (palec i mysz).
// Logika bez DOM-u: floor-plan.js.

import { h } from './dom.js';
import { TIMEZONE } from './format.js';
import {
  SHAPES, SHAPE_LABEL, STATE_LABEL, STAGE_ASPECT, tableSize, effectiveLayout, tableStates, rotateBy, clampCenter,
  layoutPayload, minutesOf,
} from './floor-plan.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const nowMinutes = () => minutesOf(hhmmFmt.format(new Date()));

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

/** Jeden stolik jako przycisk. state: 'free' | 'reserved' | 'late' | 'seated' | null (bez stanu, np. tryb edycji). */
function tableButton(t, d, { state, next, selected }) {
  const info = state ? STATE_LABEL[state] : null;
  const label = h('span', { class: 'pn-ft-label', text: t.label });
  const inner = h('span', { class: 'pn-ft-in' }, [
    state && state !== 'free' ? h('span', { class: 'pn-ft-badge' }, stateIcon(state)) : null,
    label,
    h('span', { class: 'pn-ft-seats', text: state === 'reserved' && next ? next.start_time : seatsText(t.seats) }),
  ]);
  const el = h('button', {
    type: 'button', class: `pn-ft${selected ? ' is-selected' : ''}`, 'data-id': String(t.id), 'data-state': state ?? 'edit',
    'aria-label': `Stolik ${t.label}, ${formatSeats(t.seats)}${info ? `, ${info}${state === 'reserved' && next ? ` (${next.start_time})` : ''}` : ''}`,
    'aria-pressed': selected ? 'true' : 'false',
  }, inner);
  placeTable(el, d, t.seats);
  return el;
}

function formatSeats(n) {
  const last = n % 10; const lastTwo = n % 100;
  if (n === 1) return '1 miejsce';
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'miejsca' : 'miejsc'}`;
}

function legend() {
  const item = (state, text) => h('li', { class: 'pn-legend-item' }, [
    h('span', { class: 'pn-legend-sw pn-ft', 'data-state': state, 'aria-hidden': 'true' }, state === 'free' ? null : h('span', { class: 'pn-ft-badge' }, stateIcon(state))),
    h('span', { text }),
  ]);
  return h('ul', { class: 'pn-legend', 'aria-label': 'Legenda kolorów' }, [
    item('free', 'Wolny'),
    item('reserved', 'Zarezerwowany (trwa albo zaczyna się w ciągu godziny; widać godzinę)'),
    item('late', 'Spóźnia się'),
    item('seated', 'Są na miejscu'),
  ]);
}

function stageFrame(label) {
  return h('div', { class: 'pn-stage', role: 'group', 'aria-label': label, style: `aspect-ratio: ${STAGE_ASPECT} / 1` });
}

/** Stany stolików dla podanych wierszy: „teraz” (live) albo o wybranej godzinie. */
function statesFor(tables, rows, settings, { live, at }) {
  return tableStates(tables, rows, { at, live, graceMin: settings.noshow_grace_min ?? 15 });
}

// =====================================================================
// Widok „Sala” w widoku dnia
// =====================================================================
export function createFloor({ api, tables, settings, isOwner, getRows, getDate, getToday, renderRow }) {
  const stage = stageFrame('Plan sali');
  const timeInput = h('input', { type: 'time', step: '300', class: 'pn-input pn-date-input', 'aria-label': 'Godzina, dla której pokazać stan sali' });
  const nowBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Teraz', 'aria-pressed': 'true' });
  const timeBox = h('div', { class: 'pn-floor-time' }, [h('span', { class: 'pn-label', text: 'Stan sali o godz.' }), timeInput, nowBtn]);
  const editBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Edytuj układ' });
  const saveBtn = h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: 'Zapisz' });
  const cancelBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Anuluj' });
  const editBar = h('div', { class: 'pn-actions' });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  const menu = h('div', { class: 'pn-floor-menu' });
  const details = h('div', { class: 'pn-floor-details' });
  const legendBox = h('div', {}, legend());
  const hint = h('p', { class: 'pn-hint' });
  const empty = h('p', { class: 'pn-empty', text: 'Nie ma jeszcze włączonych stolików.' });

  const node = h('div', { class: 'pn-floor' }, [
    h('div', { class: 'pn-floor-head' }, [timeBox, editBar]),
    stage, hint, status, menu, legendBox, details,
  ]);

  let mode = 'now';          // 'now' | 'time'
  let timeValue = '19:00';
  let lastDate = null;
  let selectedId = null;
  let editing = false;
  let draft = null;          // Map id → { x, y, shape, rotation } w trybie edycji
  let original = null;
  let drag = null;
  let saving = false;
  const els = new Map();     // id → przycisk stolika

  const tableById = (id) => tables.find((t) => t.id === id);
  const isLive = () => getDate() === getToday();

  function syncDate() {
    const date = getDate();
    if (date === lastDate) return;
    lastDate = date;
    selectedId = null;
    mode = date === getToday() ? 'now' : 'time';
    if (mode === 'time' && !/^\d{2}:\d{2}$/.test(timeValue)) timeValue = '19:00';
  }

  function currentAt() {
    return mode === 'now' && isLive() ? nowMinutes() : minutesOf(timeInput.value || timeValue) ?? 0;
  }

  // ——— rysowanie ———

  function renderEditBar() {
    editBar.replaceChildren(...(editing
      ? [saveBtn, cancelBtn]
      : isOwner && tables.length ? [editBtn] : []));
  }

  function renderStage() {
    els.clear();
    const emptyNow = tables.length === 0;
    legendBox.hidden = editing || emptyNow;
    timeBox.hidden = editing || emptyNow;
    if (emptyNow) { stage.replaceChildren(empty); hint.textContent = ''; return; }
    stage.replaceChildren();
    const layout = editing ? draft : effectiveLayout(tables);
    const st = editing ? null : statesFor(tables, getRows(), settings, { live: mode === 'now' && isLive(), at: currentAt() });
    for (const t of tables) {
      const d = layout.get(t.id);
      const s = st?.get(t.id);
      const el = tableButton(t, d, { state: editing ? null : s.state, next: s?.next, selected: t.id === selectedId });
      els.set(t.id, el);
      if (editing) attachDrag(el, t);
      else el.addEventListener('click', () => { selectedId = selectedId === t.id ? null : t.id; markSelected(); renderDetails(); });
      stage.append(el);
    }
    hint.textContent = editing
      ? 'Przeciągnij stolik palcem albo myszą. Stuknij stolik, żeby zmienić jego kształt albo go obrócić. Strzałki na klawiaturze też przesuwają.'
      : ([...layout.values()].some((p) => p.auto)
        ? 'Część stolików program rozłożył sam. „Edytuj układ” pozwala ustawić je tak, jak stoją naprawdę.' : '');
  }

  function markSelected() {
    for (const [id, el] of els) {
      const on = id === selectedId;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function renderDetails() {
    if (editing || selectedId === null) { details.replaceChildren(); return; }
    const t = tableById(selectedId);
    if (!t) { details.replaceChildren(); return; }
    const st = statesFor(tables, getRows(), settings, { live: mode === 'now' && isLive(), at: currentAt() }).get(t.id);
    const when = isLive() ? 'Dziś' : 'Tego dnia';
    details.replaceChildren(
      h('h2', { class: 'pn-form-title', text: `Stolik ${t.label} · ${formatSeats(t.seats)}` }),
      h('p', { class: 'pn-meta', text: `Stan: ${STATE_LABEL[st.state]}` }),
      st.rows.length
        ? h('ol', { class: 'pn-list', 'aria-label': `Rezerwacje przy stoliku ${t.label}` }, st.rows.map((r) => renderRow(r)))
        : h('p', { class: 'pn-hint', text: `${when} nie ma tu rezerwacji.` }),
    );
  }

  function renderMenu() {
    if (!editing || selectedId === null) {
      if (editing) menu.replaceChildren(h('p', { class: 'pn-hint', text: 'Nic nie wybrano. Stuknij stolik.' }));
      else menu.replaceChildren();
      return;
    }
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
        id: t.id, pointerId: e.pointerId, rect,
        offX: e.clientX - (rect.left + (d.x / 100) * rect.width),
        offY: e.clientY - (rect.top + (d.y / 100) * rect.height),
      };
      el.setPointerCapture?.(e.pointerId);
      el.classList.add('is-dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || drag.pointerId !== e.pointerId || drag.id !== t.id) return;
      const d = draft.get(t.id);
      const x = ((e.clientX - drag.offX - drag.rect.left) / drag.rect.width) * 100;
      const y = ((e.clientY - drag.offY - drag.rect.top) / drag.rect.height) * 100;
      Object.assign(d, clampCenter(x, y, d.shape, t.seats));
      d.auto = false;
      applyOne(t.id);
    });
    const end = (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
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
    original = effectiveLayout(tables);
    draft = new Map([...original].map(([id, d]) => [id, { ...d }]));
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
      status.textContent = 'Zapisano układ sali.';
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
    timeInput.value = mode === 'now' && isLive() ? hhmmFmt.format(new Date()) : timeValue;
    nowBtn.disabled = !isLive();
    nowBtn.setAttribute('aria-pressed', String(mode === 'now' && isLive()));
    renderEditBar();
    renderStage();
    renderMenu();
    renderDetails();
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
// Wybór stolika na planie (formularz „+ Gość z ulicy”)
// =====================================================================
export function createPlanPicker({ tables, settings, getRows, isToday, onPick }) {
  const stage = stageFrame('Plan sali: wybierz stolik');
  const note = h('p', { class: 'pn-hint' });
  const node = h('div', { class: 'pn-picker' }, [stage, note, legend()]);
  let selectedId = null;

  function draw() {
    if (!tables.length) { stage.replaceChildren(h('p', { class: 'pn-empty', text: 'Brak stolików.' })); return; }
    const layout = effectiveLayout(tables);
    const live = isToday();
    // na dzień inny niż dziś nie mamy rezerwacji z dziś — pokazujemy sam plan, bez kolorów stanu
    const st = live ? statesFor(tables, getRows(), settings, { live: true, at: nowMinutes() }) : null;
    stage.replaceChildren(...tables.map((t) => {
      const s = st?.get(t.id);
      const el = tableButton(t, layout.get(t.id), { state: s ? s.state : 'free', next: s?.next, selected: t.id === selectedId });
      el.addEventListener('click', () => {
        selectedId = selectedId === t.id ? null : t.id;
        note.textContent = selectedId === null ? '' : `Wybrany stolik ${t.label}${s && s.state !== 'free' ? ` (${STATE_LABEL[s.state]}, system i tak nie wpuści podwójnej rezerwacji)` : ''}.`;
        onPick(selectedId);
        draw();
      });
      return el;
    }));
  }
  draw();
  return {
    node,
    set(id) { selectedId = id; draw(); },
    redraw: draw,
  };
}
