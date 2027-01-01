// Plan sali z góry w panelu: stan stolików, przełączanie sal, tryb edycji (dodawanie, przeciąganie, kształt, miejsca, obrót, usuwanie)
// i wybór stolików do rezerwacji (createPlanPicker). Bez bibliotek; przeciąganie przez pointer events (palec i mysz).
// Logika bez DOM-u: floor-plan.js.

import { h } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { nowMinutes, formatPeople } from './format.js';
import {
  SHAPES, SHAPE_LABEL, SHAPE_RATIO, STATE_LABEL, STAGE_ASPECT, tableSize, tableDrawing, seatsUsed, spanOf, effectiveLayout, freeSpot, resizeRoom, scaleOf, ROOM_SCALES, tableStates, rotateBy, clampCenter,
  layoutPayload, soonMin, stayText, minutesOf, roomsOf, DEFAULT_ROOM,
} from './floor-plan.js';
import { openTables, freeUntil, seatSlot, hhmm } from './phone-slots.js';

const seatsText = (n) => `${n} os.`;

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };

/** Blat i krzesła dookoła. taken = ile miejsc zajmują goście (wypełnione krzesła). */
function drawTable(shape, seats, taken) {
  const { width, body, chairs } = tableDrawing(shape, seats);
  const root = svg('svg', { class: 'pn-ft-draw', viewBox: `0 0 ${width} 100`, 'aria-hidden': 'true' });
  root.append(
    ...chairs.map((c, i) => svg('rect', { class: i < taken ? 'pn-ft-chair is-taken' : 'pn-ft-chair', x: c.x - c.w / 2, y: c.y - c.h / 2, width: c.w, height: c.h, rx: 4, transform: `rotate(${c.turn} ${c.x} ${c.y})` })),
    svg('rect', { class: 'pn-ft-top', x: body.x, y: body.y, width: body.w, height: body.h, rx: shape === 'round' ? body.w / 2 : 9 }),
  );
  return root;
}

/** Ustawia wygląd przycisku stolika: pozycja, rozmiar, kształt, obrót. */
function placeTable(el, d, seats) {
  const { w } = tableSize(d.shape, seats, d.scale);
  el.style.left = `${d.x}%`;
  el.style.top = `${d.y}%`;
  el.style.width = `${w}%`;
  el.style.aspectRatio = `${SHAPE_RATIO[d.shape]} / 1`;
  el.style.setProperty('--rot', `${d.rotation}deg`);
  el.style.setProperty('--unrot', `${-d.rotation}deg`);
  el.dataset.shape = d.shape;
  el.dataset.turned = d.rotation % 90 ? 'skos' : d.rotation % 180 ? 'bok' : '';      // podpis musi wyjść poza róg obróconego stolika
}

/**
 * Jeden stolik jako przycisk: numer na blacie, krzesła dookoła, pod numerem krótki dopisek, gdy jest co powiedzieć.
 * note: { pre, text, wide } — „do 20:00”. Na małym stoliku (telefon) bez „do”, a z wide wcale: sama godzina znaczyłaby tam coś innego.
 * state: klucz STATE_LABEL, 'busy', 'small', 'unknown' (wybór: zajęty, za mały, nie ma jeszcze godziny) albo null (tryb edycji).
 * taken = ile osób siedzi albo przyjdzie; info = do czytnika.
 */
function tableButton(t, d, { state, note, info, selected, taken = 0 }) {
  const inner = h('span', { class: 'pn-ft-in' }, [
    h('strong', { class: 'pn-ft-label', text: t.label }),
    note ? h('span', { class: `pn-ft-cap${note.wide ? ' is-wide' : ''}` }, [note.pre ? h('span', { class: 'pn-ft-pre', text: `${note.pre} ` }) : null, note.text]) : null,
  ]);
  const el = h('button', {
    type: 'button', class: `pn-ft${selected ? ' is-selected' : ''}`, 'data-id': String(t.id), 'data-state': state ?? 'edit',
    'aria-label': `Stolik ${t.label}, ${formatSeats(t.seats)}${info ? `, ${info}` : ''}`,
    'aria-pressed': selected ? 'true' : 'false',
  }, [drawTable(d.shape, t.seats, taken), inner]);
  placeTable(el, d, t.seats);
  return el;
}

/** word i sub: pełne słowa (czytnik ekranu), note: skrót na blacie. Kolor mówi resztę: żółty „od 16:30”, czerwony „do 17:15”, spóźnieni „20 min”. */
function caption({ state, next }, at) {
  if (state === 'reserved') return { word: 'rezerwacja', sub: `od ${next.start_time}`, note: { pre: 'od', text: next.start_time } };
  if (state === 'late') return { word: 'spóźnia się', sub: `${at - spanOf(next).start} min`, note: { text: `${at - spanOf(next).start} min` } };
  if (state === 'seated' && next.source === 'walk_in') return { word: 'zajęty', sub: stayText(next), note: { pre: 'od', text: next.start_time, wide: true } };
  if (state === 'seated') return { word: 'zajęty', sub: `do ${next.end_time}`, note: { pre: 'do', text: next.end_time } };
  return { word: 'wolny' };
}

export function formatSeats(n) {
  const last = n % 10; const lastTwo = n % 100;
  if (n === 1) return '1 miejsce';
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'miejsca' : 'miejsc'}`;
}

/** Sale jako pigułki. getTables() → stoliki do pokazania; extra: nazwy sal, które jeszcze nie mają stolika (edycja). */
function createRooms(getTables, onChange) {
  let chosen = null;
  let extra = [];
  const node = h('div', { class: 'pn-pills pn-rooms', role: 'group', 'aria-label': 'Sala' });

  function rooms() {
    const list = roomsOf(getTables());
    return [...list, ...extra.filter((name) => !list.some((r) => r.name === name)).map((name) => ({ name, tables: [] }))];
  }
  function current() {
    const list = rooms();
    const room = list.find((r) => r.name === chosen) ?? list[0] ?? { name: DEFAULT_ROOM, tables: [] };
    const focused = node.contains(document.activeElement) ? document.activeElement.textContent : null;
    node.hidden = list.length < 2;
    node.replaceChildren(...list.map((r) => h('button', { type: 'button', class: 'pn-pill', text: r.name, 'aria-pressed': String(r.name === room.name), onclick: () => { chosen = r.name; onChange(); } })));
    if (focused) [...node.children].find((b) => b.textContent === focused)?.focus({ preventScroll: true });
    return room;
  }
  return {
    node, current,
    names: () => rooms().map((r) => r.name),
    add(name) { extra = [...extra, name]; chosen = name; },
    forget() { extra = []; },
    /** Pokazuje salę, w której stoi ten stolik. */
    show(tableId) { chosen = roomsOf(getTables()).find((r) => r.tables.some((t) => t.id === tableId))?.name ?? chosen; },
  };
}

function legend(items) {
  return h('ul', { class: 'pn-legend', 'aria-label': 'Legenda kolorów' }, items.map(([state, text, inside]) => h('li', { class: 'pn-legend-item' }, [
    h('span', { class: 'pn-legend-sw', 'data-state': state, 'aria-hidden': 'true', text: inside ?? '' }),
    h('span', { text }),
  ])));
}

function stageFrame(label) {
  return h('div', { class: 'pn-stage', role: 'group', 'aria-label': label, style: `aspect-ratio: ${STAGE_ASPECT} / 1` });
}
/** Ściany sali. Duża sala na telefonie nie mieści się w szerokości ekranu: przewija się w bok zamiast zmniejszać stoliki. */
const stageScroll = (stage) => h('div', { class: 'pn-stage-scroll' }, h('div', { class: 'pn-stage-room' }, stage));
const setScale = (stage, scale) => stage.parentElement.style.setProperty('--scale', String(scale));

// =====================================================================
// Plan sali w „Rezerwacje”: stan na żywo i tryb edycji (dodawanie, przesuwanie, kształt, miejsca, usuwanie)
// =====================================================================
const NEW_SEATS = { round: 2, square: 4, rect: 6, booth: 4 };
const MAX_SEATS = 30;
const MAX_LABEL = 20;
/** Od ilu osób oddawać nowy stolik: duży nie powinien iść dla pary. */
const minPartyFor = (seats) => Math.max(1, Math.ceil(seats / 2));

/** v13: baza zna wielkość sali i kanapy. */
export function createFloor({ api, tables, settings, isOwner, v13, getRows, getDate, getToday, onTable, onTables, toast }) {
  let editing = false;
  let plan = [];             // edycja: kopie stolików { id, label, seats, room, isNew }; nowe mają ujemne id
  let draft = null;          // edycja: Map id → { x, y, shape, rotation }
  const scales = new Map();  // edycja: nazwa sali → wielkość
  let removed = [];          // edycja: usunięte stoliki, które są już w bazie
  let known = [];            // edycja: wszystkie stoliki z bazy, także wyłączone (numery nie mogą się powtórzyć)
  let touched = false;       // edycja: coś już poszło do bazy
  let lastNew = 0;
  let selectedId = null;
  let drag = null;
  let saving = false;
  let mode = 'now';          // 'now' | 'time'
  let timeValue = '19:00';
  let lastDate = null;
  const els = new Map();     // id → przycisk stolika

  const rooms = createRooms(() => (editing ? plan : tables), () => { selectedId = null; update(true); });
  const stage = stageFrame('Plan sali');
  const timeInput = h('input', { type: 'time', step: '300', class: 'pn-input pn-date-input', 'aria-label': 'Godzina, dla której pokazać stan sali' });
  const nowBtn = h('button', { type: 'button', class: 'pn-pill', text: 'Teraz', 'aria-pressed': 'true' });
  const timeBox = h('div', { class: 'pn-floor-time' }, [h('span', { class: 'pn-meta pn-floor-at', text: 'Stan na' }), timeInput, nowBtn]);
  const editBtn = h('button', { type: 'button', class: 'pn-btn pn-btn-small' }, [icon('pencil', 18), 'Edytuj salę']);
  const saveBtn = h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: 'Zapisz' });
  const cancelBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Anuluj' });
  const sizeText = h('output', { 'aria-live': 'polite' });
  const sizeBtn = (text, label, dir) => h('button', { type: 'button', class: 'pn-btn', text, 'aria-label': label, onclick: () => resize(dir) });
  const smaller = sizeBtn('−', 'Mniejsza sala', -1);
  const larger = sizeBtn('+', 'Większa sala', 1);
  const sizeBox = h('div', { class: 'pn-floor-size', role: 'group', 'aria-label': 'Wielkość sali' }, [h('span', { text: 'Wielkość sali' }), smaller, sizeText, larger]);
  const shapes = SHAPES.filter((x) => v13 || x !== 'booth');
  const toolbar = h('div', { class: 'pn-floor-tools', hidden: true }, [
    ...shapes.map((shape) => h('button', { type: 'button', class: 'pn-btn pn-btn-small', onclick: () => addTable(shape) }, [icon(shape, 18), `+ ${SHAPE_LABEL[shape]}`])),
    h('button', { type: 'button', class: 'pn-btn pn-btn-small', text: '+ Sala', onclick: addRoom }),
    v13 ? sizeBox : null,
    h('div', { class: 'pn-floor-save' }, [cancelBtn, saveBtn]),
  ]);
  const elsewhere = h('div', { class: 'pn-floor-else', role: 'status', hidden: true });       // na kogo czekamy w salach, których teraz nie widać
  const status = h('p', { class: 'pn-status', role: 'alert' });
  const menu = h('div', { class: 'pn-floor-menu' });
  const legendNow = legend([['free', 'Wolny'], ['reserved', 'Rezerwacja od tej godziny'], ['late', 'Tyle się spóźniają', 'min'], ['seated', 'Zajęty do tej godziny']]);
  const legendThen = legend([['free', 'Wolny o tej godzinie'], ['reserved', 'Rezerwacja od tej godziny']]);      // inny dzień albo godzina: nikt nie przyjdzie „niedługo”
  const legendBox = h('div', { class: 'pn-floor-key' }, [legendNow, legendThen, h('p', { class: 'pn-meta pn-floor-help', text: 'Zamalowane krzesła to liczba gości. Czerwony bez godziny albo z „od” to goście bez rezerwacji. Kliknij stolik, żeby zobaczyć, kto przy nim jest, albo zaznaczyć gości bez rezerwacji.' })]);

  // Stoi w nagłówku dnia, w jednej linii z datą (panel-day.js).
  const tools = h('div', { class: 'pn-floor-head' }, [timeBox, isOwner ? editBtn : null]);
  const node = h('div', { class: 'pn-floor' }, [
    rooms.node,
    toolbar, status, elsewhere,
    h('div', { class: 'pn-floor-work' }, [stageScroll(stage), menu]),
    legendBox,
  ]);

  const isLive = () => getDate() === getToday();
  const live = () => mode === 'now' && isLive();

  function syncDate() {
    const date = getDate();
    if (date === lastDate) return;
    lastDate = date;
    mode = date === getToday() ? 'now' : 'time';
  }

  const currentAt = () => (live() ? nowMinutes() : minutesOf(timeValue) ?? 0);
  const states = (list) => tableStates(list, getRows(), { at: currentAt(), live: live(), graceMin: settings.noshow_grace_min ?? 15, soon: soonMin(settings) });

  // ——— rysowanie ———

  function renderStage() {
    els.clear();
    const room = rooms.current();
    const none = !editing && tables.length === 0;
    node.classList.toggle('is-editing', editing);
    legendBox.hidden = editing || none;
    legendNow.hidden = !live();
    legendThen.hidden = live();
    timeBox.hidden = editing || none;
    editBtn.hidden = editing;
    toolbar.hidden = !editing;
    renderElsewhere(room);
    const scale = editing ? scaleNow(room.name) : scaleOf(room.tables);
    setScale(stage, scale);
    sizeText.textContent = `${Math.round(scale * 100)}%`;
    smaller.disabled = scale <= ROOM_SCALES[0];
    larger.disabled = scale >= ROOM_SCALES.at(-1);
    if (none || !room.tables.length) {
      stage.replaceChildren(h('p', { class: 'pn-empty', text: editing ? 'Pusta sala. Dodaj pierwszy stolik przyciskiem u góry.' : 'Nie ma jeszcze stolików.' }));
      return;
    }
    const layout = editing ? draft : effectiveLayout(room.tables);
    const st = editing ? null : states(room.tables);
    stage.replaceChildren(...room.tables.map((t) => {
      const s = st?.get(t.id);
      const { word, sub, note } = s ? caption(s, currentAt()) : { note: { text: seatsText(t.seats) } };
      const taken = s?.next ? seatsUsed(s.next, t, tables) : 0;
      const el = tableButton(t, layout.get(t.id), {
        state: s?.state ?? null, note, taken, info: s ? [word ?? STATE_LABEL[s.state], sub, taken ? formatPeople(taken) : null].filter(Boolean).join(', ') : null, selected: editing && t.id === selectedId,
      });
      els.set(t.id, el);
      if (editing) attachDrag(el, t);
      else el.addEventListener('click', () => onTable(t, { state: s.state, next: s.next, rows: s.rows, live: live(), at: currentAt() }));
      return el;
    }));
  }


  /** Na kogo czekamy w innych salach: „Ogródek: sprawdź stolik 9”. Kliknięcie pokazuje tę salę. */
  function renderElsewhere(room) {
    const lines = editing || !live() ? [] : roomsOf(tables).filter((r) => r.name !== room.name).flatMap((r) => {
      const st = states(r.tables);
      const late = r.tables.filter((t) => st.get(t.id)?.state === 'late');
      return late.length ? [{ id: late[0].id, text: `${r.name}: goście powinni już być, stolik ${late.map((t) => t.label).join(', ')}` }] : [];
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

  // ——— edycja: jeden stolik ———

  const itemById = (id) => plan.find((t) => t.id === id);

  function renderMenu() {
    if (!editing) { menu.replaceChildren(); return; }
    const t = itemById(selectedId);
    if (!t) {
      menu.replaceChildren(h('p', { class: 'pn-hint', text: 'Przeciągnij stolik, żeby go przesunąć. Kliknij, żeby zmienić kształt, liczbę miejsc albo go usunąć.' }));
      return;
    }
    const d = draft.get(t.id);
    const redraw = () => { Object.assign(d, clampCenter(d.x, d.y, d.shape, t.seats, d.scale)); renderStage(); renderMenu(); };
    const key = menu.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const tool = (focus, attrs, children) => h('button', { type: 'button', class: 'pn-btn', 'data-focus': focus, ...attrs }, children);
    const turn = (dir) => () => { d.rotation = rotateBy(d.rotation, dir); redraw(); };
    const seats = (by) => () => { t.seats = Math.min(MAX_SEATS, Math.max(1, t.seats + by)); redraw(); };
    const label = t.isNew ? h('input', { type: 'text', class: 'pn-input', maxlength: String(MAX_LABEL), value: t.label, autocomplete: 'off' }) : null;
    label?.addEventListener('input', () => { t.label = label.value.trim(); const cap = els.get(t.id)?.querySelector('.pn-ft-label'); if (cap) cap.textContent = t.label; });
    menu.replaceChildren(h('div', { class: 'pn-form' }, [
      h('h2', { class: 'pn-form-title', text: t.isNew ? 'Nowy stolik' : `Stolik ${t.label}` }),
      label ? h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Numer albo nazwa' }), label]) : null,
      h('div', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Miejsca' }), h('div', { class: 'pn-stepper' }, [
        tool('less', { 'aria-label': 'Mniej miejsc', disabled: t.seats <= 1, onclick: seats(-1) }, '−'),
        h('output', { 'aria-live': 'polite', text: String(t.seats) }),
        tool('more', { 'aria-label': 'Więcej miejsc', disabled: t.seats >= MAX_SEATS, onclick: seats(1) }, '+'),
      ])]),
      h('div', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Kształt' }), h('div', { class: 'pn-tools', role: 'group', 'aria-label': 'Kształt' }, shapes.map((x) => tool(x, {
        'aria-label': SHAPE_LABEL[x], title: SHAPE_LABEL[x], 'aria-pressed': String(d.shape === x), onclick: () => { d.shape = x; redraw(); },
      }, icon(x, 22))))]),
      h('div', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Obrót' }), h('div', { class: 'pn-tools' }, [
        tool('left', { 'aria-label': 'Obróć w lewo', title: 'Obróć w lewo', onclick: turn(-1) }, icon('turnLeft', 22)),
        tool('right', { 'aria-label': 'Obróć w prawo', title: 'Obróć w prawo', onclick: turn(1) }, icon('turnRight', 22)),
      ])]),
      h('button', { type: 'button', class: 'pn-btn pn-btn-danger', text: 'Usuń stolik', onclick: () => removeTable(t) }),
    ]));
    if (key) menu.querySelector(`[data-focus="${key}"]`)?.focus({ preventScroll: true });
  }

  function addTable(shape) {
    const name = rooms.current().name;
    const used = new Set([...known, ...plan].map((t) => t.label.toLowerCase()));
    let n = 1;
    while (used.has(String(n))) n++;
    const t = { id: --lastNew, label: String(n), seats: NEW_SEATS[shape], room: name === DEFAULT_ROOM ? null : name, isNew: true };
    const here = plan.filter((x) => (x.room || DEFAULT_ROOM) === name).map((x) => ({ ...draft.get(x.id), seats: x.seats }));
    const scale = scaleNow(name);
    const spot = freeSpot(here, shape, t.seats, scale);
    plan = [...plan, t];
    draft.set(t.id, { x: spot.x, y: spot.y, shape, rotation: 0, scale });
    selectedId = t.id;
    rooms.show(t.id);
    renderStage();
    renderMenu();
  }

  function removeTable(t) {
    plan = plan.filter((x) => x !== t);
    draft.delete(t.id);
    if (!t.isNew) removed = [...removed, t];
    selectedId = null;
    renderStage();
    renderMenu();
  }

  const scaleNow = (name) => scales.get(name) ?? 1;

  function resize(dir) {
    const { name, tables: list } = rooms.current();
    const from = scaleNow(name);
    const to = dir > 0 ? ROOM_SCALES.find((x) => x > from) : ROOM_SCALES.findLast((x) => x < from);
    if (!to) return;
    const spots = resizeRoom(list.map((t) => ({ ...draft.get(t.id), id: t.id, seats: t.seats })), from, to);
    status.textContent = spots ? '' : 'Mniejsza sala nie pomieści tych stolików. Zsuń je bliżej siebie albo usuń któryś.';
    if (!spots) return;
    scales.set(name, to);
    for (const [id, p] of spots) Object.assign(draft.get(id), p, { scale: to });
    renderStage();
    renderMenu();
  }

  function addRoom() {
    const input = h('input', { type: 'text', class: 'pn-input', maxlength: '40', autocomplete: 'off', placeholder: 'np. Ogródek, Piętro' });
    const note = h('p', { class: 'pn-status', role: 'alert' });
    const form = h('form', { class: 'pn-modal-form', novalidate: true }, [
      h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Nazwa sali' }), input]), note,
      h('div', { class: 'pn-actions' }, h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Dodaj salę' })),
    ]);
    const modal = openModal({ title: 'Nowa sala', content: form });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (!name) { note.textContent = 'Wpisz nazwę sali.'; return; }
      if (rooms.names().some((x) => x.toLocaleLowerCase('pl') === name.toLocaleLowerCase('pl'))) { note.textContent = 'Taka sala już jest.'; return; }
      modal.close();
      rooms.add(name);
      selectedId = null;
      renderStage();
      renderMenu();
    });
    input.focus();
  }

  // ——— przeciąganie ———

  function applyOne(t) {
    const el = els.get(t.id);
    if (el) placeTable(el, draft.get(t.id), t.seats);
  }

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
      if (!drag.moved) return;
      const d = draft.get(t.id);
      const x = ((e.clientX - drag.offX - drag.rect.left) / drag.rect.width) * 100;
      const y = ((e.clientY - drag.offY - drag.rect.top) / drag.rect.height) * 100;
      Object.assign(d, clampCenter(x, y, d.shape, t.seats, d.scale));
      applyOne(t);
    });
    const end = (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (!drag.moved) menu.scrollIntoView({ block: 'nearest' });      // stuknięcie, nie przeciąganie: pokaż ustawienia stolika, choćby były pod krawędzią ekranu
      drag = null;
      el.classList.remove('is-dragging');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', () => { if (selectedId !== t.id) { selectedId = t.id; markSelected(); renderMenu(); } });      // klawiatura: Enter
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 5 : 1;
      const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] ?? 0;
      const dy = { ArrowUp: -step, ArrowDown: step }[e.key] ?? 0;
      if (!dx && !dy) return;
      e.preventDefault();
      const d = draft.get(t.id);
      Object.assign(d, clampCenter(d.x + dx, d.y + dy, d.shape, t.seats, d.scale));
      applyOne(t);
    });
  }

  // ——— wejście, zapis, wyjście ———

  async function startEdit() {
    editBtn.disabled = true;
    status.textContent = '';
    try {
      const res = await api.getSettings();
      if (!res?.ok) throw new Error(res?.message ?? 'settings');
      known = res.tables;
    } catch (err) {
      console.error('Panel: edycja sali', err);
      status.textContent = 'Nie udało się otworzyć edycji. Sprawdź połączenie i spróbuj ponownie.';
      return;
    } finally {
      editBtn.disabled = false;
    }
    plan = tables.map((t) => ({ id: t.id, label: t.label, seats: t.seats, room: t.room ?? null, isNew: false }));
    draft = new Map(roomsOf(tables).flatMap((r) => [...effectiveLayout(r.tables)].map(([id, d]) => [id, { ...d }])));
    scales.clear();
    for (const r of roomsOf(tables)) scales.set(r.name, scaleOf(r.tables));
    removed = [];
    touched = false;
    selectedId = null;
    editing = true;
    update(true);
  }

  function stopEdit() {
    editing = false;
    drag = null;
    draft = null;
    plan = [];
    removed = [];
    selectedId = null;
    rooms.forget();
    update(true);
  }

  /** Zapis idzie po kolei. Co się już udało, znika z listy zmian, więc po błędzie można poprawić i zapisać resztę. */
  async function commit() {
    const check = (res) => { if (!res?.ok) throw Object.assign(new Error(res?.message ?? ''), { shown: res?.message }); touched = true; return res; };
    for (const t of plan.filter((x) => x.isNew)) {
      const off = known.find((x) => !x.active && x.label.toLowerCase() === t.label.toLowerCase());      // kiedyś usunięty stolik o tym numerze: wraca
      const fields = { seats: t.seats, min_party: minPartyFor(t.seats), ...(t.room && { room: t.room }) };
      const res = check(off ? await api.updateTable(off.id, { ...fields, room: t.room ?? '', active: true }) : await api.addTable({ label: t.label, ...fields }));
      known = res.tables;
      const d = draft.get(t.id);
      draft.delete(t.id);
      t.id = known.find((x) => x.label.toLowerCase() === t.label.toLowerCase()).id;
      t.isNew = false;
      draft.set(t.id, d);
    }
    for (const t of plan) {
      const was = known.find((x) => x.id === t.id);
      if (was && was.seats !== t.seats) known = check(await api.updateTable(t.id, { seats: t.seats, min_party: Math.min(was.min_party, t.seats) })).tables;
    }
    for (const t of [...removed]) {
      known = check(await api.updateTable(t.id, { active: false })).tables;
      removed = removed.filter((x) => x !== t);
    }
    if (draft.size) check(await api.setTableLayout(layoutPayload(draft)));
  }

  async function save() {
    if (saving) return;
    const labels = [...plan, ...removed, ...known.filter((k) => k.active && !plan.some((t) => t.id === k.id) && !removed.some((t) => t.id === k.id))].map((t) => t.label.toLowerCase());
    const bad = plan.find((t) => t.isNew && (!t.label || labels.filter((x) => x === t.label.toLowerCase()).length > 1));
    if (bad) {
      selectedId = bad.id;
      rooms.show(bad.id);
      renderStage();
      renderMenu();
      status.textContent = bad.label ? `Stolik „${bad.label}” już jest. Wpisz inny numer.` : 'Wpisz numer nowego stolika.';
      return;
    }
    saving = true;
    saveBtn.disabled = cancelBtn.disabled = true;
    status.textContent = '';
    try {
      await commit();
      await onTables();
      stopEdit();
      toast('Zapisano salę.');
    } catch (err) {
      console.error('Panel: zapis sali', err);
      status.textContent = err.shown ?? 'Nie udało się zapisać sali. Sprawdź połączenie i spróbuj ponownie.';
      selectedId = null;
      renderStage();
      renderMenu();
      status.scrollIntoView({ block: 'nearest' });
    } finally {
      saving = false;
      saveBtn.disabled = cancelBtn.disabled = false;
    }
  }

  async function cancel() {
    status.textContent = '';
    if (touched) await onTables();       // część zmian zapisała się przed błędem: pokaż stan z bazy
    stopEdit();
  }

  // ——— odświeżanie ———

  function update(force = false) {
    syncDate();
    if (editing && !force) return;     // nie ruszamy planu, gdy ktoś go przestawia
    if (document.activeElement !== timeInput) timeInput.value = live() ? hhmm(nowMinutes()) : timeValue;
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
  cancelBtn.addEventListener('click', cancel);
  saveBtn.addEventListener('click', save);

  return {
    node, tools, update: () => update(),
    /** Ktoś wychodzi z planu w trakcie edycji: niezapisane zmiany przepadają, więc pytamy. */
    leave() {
      if (!editing) return true;
      if (saving || !window.confirm('Masz otwartą edycję sali. Wyjść bez zapisywania?')) return false;
      cancel();
      return true;
    },
    dispose() { drag = null; },
  };
}

// =====================================================================
// Wybór stolika (albo kilku zsuniętych) do rezerwacji
// =====================================================================
/**
 * getState() → { rows, start, duration, party, ignoreId, showUntil } albo null, gdy termin jeszcze nieznany (wtedy bez kolorów).
 * multi: czy wolno zsunąć kilka stolików (baza od migracji 0010).
 * showUntil: pod wolnym stolikiem pisze, do której jest wolny (gość bez rezerwacji, przesiadka).
 */
export function createPlanPicker({ tables, getState, onChange, multi = true }) {
  const rooms = createRooms(() => tables, () => draw());
  const stage = stageFrame('Plan sali: wybierz stolik');
  const node = h('div', { class: 'pn-picker' }, [
    rooms.node, stageScroll(stage), legend([['free', 'Wolny o tej godzinie'], ...(multi ? [['small', 'Wolny, ale za mały (można zsunąć)']] : []), ['busy', 'Zajęty']]),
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
    setScale(stage, scaleOf(room.tables));
    const hadFocus = stage.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    stage.replaceChildren(...room.tables.map((t) => {
      const busy = open !== null && !open.has(t.id);
      const small = !busy && multi && Boolean(s?.party) && t.seats < s.party && !ids.includes(t.id);
      const until = !busy && s?.showUntil ? freeUntil(t, s.rows, s.start) : null;
      const el = tableButton(t, layout.get(t.id), {
        state: !s ? 'unknown' : busy ? 'busy' : small ? 'small' : 'free', note: until ? { pre: 'do', text: until } : null,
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

// =====================================================================
// „Gdzie usiedli?”: sala taka, jaka jest teraz. Jedno stuknięcie w stolik i gotowe.
// =====================================================================
/** getState() → { rows, party, now, duration, soon, graceMin } albo null (jeszcze się wczytuje). onPick(stolik, slot z seatSlot). */
export function createSeatPicker({ tables, getState, onPick }) {
  const rooms = createRooms(() => tables, () => draw());
  const stage = stageFrame('Plan sali: gdzie usiedli goście');
  const node = h('div', { class: 'pn-picker' }, [rooms.node, stageScroll(stage)]);

  function draw() {
    const room = rooms.current();
    const s = getState();
    const layout = effectiveLayout(room.tables);
    const states = s ? tableStates(room.tables, s.rows, { at: s.now, live: true, graceMin: s.graceMin, soon: s.soon }) : null;
    setScale(stage, scaleOf(room.tables));
    stage.replaceChildren(...room.tables.map((t) => {
      const now = states?.get(t.id);
      const slot = s ? seatSlot(t, s.rows, s) : null;
      const small = s && t.seats < s.party;
      const { word, sub, note } = !now ? {} : now.state === 'free' && small ? { word: 'za mały' } : caption(now, s.now);
      const el = tableButton(t, layout.get(t.id), {
        state: now?.state === 'free' && small ? 'small' : now?.state ?? 'unknown', note, taken: now?.next ? seatsUsed(now.next, t, tables) : 0,
        info: !now ? null : [word ?? STATE_LABEL[now.state], sub].filter(Boolean).join(', '),
      });
      el.removeAttribute('aria-pressed');
      el.disabled = !slot || small;
      el.addEventListener('click', () => onPick(t, slot));
      return el;
    }));
  }
  draw();
  return { node, redraw: draw };
}
