// Plan sali: czysta logika bez DOM-u (rozmiary, rozkład stolików bez pozycji, stan stolika w danej chwili).
// Rysowaniem zajmuje się panel-floor.js. Współrzędne to procenty sali: x — szerokości, y — wysokości.

export const SHAPES = ['round', 'square', 'rect', 'booth'];
export const SHAPE_LABEL = { round: 'Okrągły', square: 'Kwadratowy', rect: 'Prostokątny', booth: 'Kanapa' };
/** Szerokość do wysokości stolika razem z krzesłami. */
export const SHAPE_RATIO = { round: 1, square: 1, rect: 1.5, booth: 1.2 };
/** Sala jest rysowana w proporcjach 4:3 (szerokość : wysokość). Rozmiar stolika liczymy w procentach sali. */
export const STAGE_ASPECT = 4 / 3;
/**
 * Tyle minut przed rezerwacją stolik już na nią czeka: kto teraz usiądzie, posiedzi ok. półtorej godziny i nie da się go wyprosić.
 * Restauracja zmienia to w ustawieniach (soon_min); starsza baza tego pola nie zna.
 */
export const SOON_MIN = 90;
export const soonMin = (settings) => settings.soon_min ?? SOON_MIN;
/**
 * Tyle minut po czasie oczekiwania pytamy, czy goście przyszli. Potem przyjmujemy, że siedzą: obsługa nie ma obowiązku
 * niczego klikać, a zapomniane kliknięcie nie może świecić na czerwono przez cały wieczór. „Nie przyszli” można kliknąć zawsze.
 */
export const ASK_MIN = 30;

export const STATE_LABEL = {
  free: 'bez rezerwacji',
  reserved: 'zarezerwowany',
  late: 'goście powinni już być',
  seated: 'zajęty',
};

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Szerokość i wysokość stolika w procentach sali. Min. ok. 44 px przy sali szerokiej na 328 px (telefon 360). */
export function tableSize(shape, seats, scale = 1) {
  const base = clamp(14.2 + (Math.max(1, Number(seats) || 1) - 2) * 0.7, 14.2, 20) / scale;
  return { w: base * (SHAPE_RATIO[shape] ?? 1), h: base * STAGE_ASPECT };
}

/** Po ile krzeseł na bok: [góra, dół, lewo, prawo]. Długie boki najpierw, krótkie dopiero, gdy na długich brakuje miejsca. */
function sides(shape, n) {
  if (shape === 'booth') return [Math.ceil(n / 2), Math.floor(n / 2), 0, 0];
  if (shape === 'square') return [0, 1, 2, 3].map((i) => Math.floor(n / 4) + (i < n % 4 ? 1 : 0));
  const long = Math.min(n, 8);
  const ends = Math.min(n - long, 2);
  const rest = n - long - ends;
  return [Math.ceil(long / 2) + Math.ceil(rest / 2), Math.floor(long / 2) + Math.floor(rest / 2), Math.ceil(ends / 2), Math.floor(ends / 2)];
}

/**
 * Rysunek stolika z krzesłami w polu (100 × proporcje) na 100: { width, body: { x, y, w, h }, chairs: [{ x, y, w, h, turn }] }.
 * x, y krzesła to jego środek. Kolejność krzeseł = kolejność zajmowania: dwie osoby przy czwórce siedzą naprzeciwko siebie.
 */
export function tableDrawing(shape, seats) {
  const n = Math.max(1, Math.min(30, Number(seats) || 1));
  const width = 100 * (SHAPE_RATIO[shape] ?? 1);
  if (shape === 'round') {
    const chair = { w: Math.min(26, (2 * Math.PI * 45 / n) * 0.74), h: 7 };
    const half = Math.ceil(n / 2);
    const order = n % 2 ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: n }, (_, i) => (i % 2 ? half : 0) + Math.floor(i / 2));
    return { width, body: { x: 10, y: 10, w: 80, h: 80 }, chairs: order.map((i) => {
      const turn = (360 / n) * i;
      const a = (turn * Math.PI) / 180;
      return { x: 50 + 45.5 * Math.sin(a), y: 50 - 45.5 * Math.cos(a), ...chair, turn };
    }) };
  }
  const booth = shape === 'booth';
  const depth = booth ? 14 : 7;      // cienkie krzesła: na blacie musi się zmieścić numer i godzina
  const pad = depth + 3;
  const edge = booth ? 6 : pad;
  const body = { x: edge, y: pad, w: width - 2 * edge, h: 100 - 2 * pad };
  const count = sides(shape, n);
  const at = (side, i) => {
    const along = side < 2 ? body.w : body.h;
    const step = along / count[side];
    const w = booth ? step - 3 : Math.min(26, step * 0.78);
    const mid = step * (i + 0.5);
    const out = depth / 2 + 1;
    return side < 2
      ? { x: body.x + mid, y: side ? 100 - out : out, w, h: depth, turn: side ? 180 : 0 }
      : { x: side === 3 ? width - out : out, y: body.y + mid, w, h: depth, turn: side === 3 ? 90 : 270 };
  };
  const chairs = [];
  for (let i = 0; chairs.length < n; i++) for (let side = 0; side < 4; side++) if (i < count[side]) chairs.push(at(side, i));
  return { width, body, chairs };
}

/** Wielkości sali do wyboru: w dwa razy większej sali stolik zajmuje połowę szerokości co zwykle. Zapisana przy stolikach (room_scale). */
export const ROOM_SCALES = [0.75, 1, 1.25, 1.5, 1.75, 2];
export const scaleOf = (tables) => Number(tables[0]?.room_scale) || 1;

export const normShape = (s) => (SHAPES.includes(s) ? s : 'square');
export const normRotation = (r) => {
  const n = Number(r);
  return Number.isFinite(n) ? ((Math.round(n) % 360) + 360) % 360 : 0;
};
/** Obrót o 45° w prawo (dir = 1) albo w lewo (dir = -1), wynik 0–359. */
export const rotateBy = (rotation, dir) => normRotation(normRotation(rotation) + 45 * (dir < 0 ? -1 : 1));

const hasPos = (t) => t.pos_x !== null && t.pos_x !== undefined && t.pos_y !== null && t.pos_y !== undefined
  && Number.isFinite(Number(t.pos_x)) && Number.isFinite(Number(t.pos_y));

/** Środek stolika tak, żeby cały mieścił się w sali. */
export function clampCenter(x, y, shape, seats, scale = 1) {
  const { w, h } = tableSize(shape, seats, scale);
  return {
    x: clamp(x, Math.min(w / 2, 50), Math.max(100 - w / 2, 50)),
    y: clamp(y, Math.min(h / 2, 50), Math.max(100 - h / 2, 50)),
  };
}

/**
 * Układ jednej sali do narysowania: Map id → { x, y, shape, rotation, scale, auto }.
 * Stoliki z zapisaną pozycją zostają tam, gdzie są. Pozostałe (null) trafiają do wolnych komórek siatki,
 * omijając stoliki już ustawione. `auto: true` = pozycja wyliczona, nie zapisana w bazie.
 */
export function effectiveLayout(tables) {
  const out = new Map();
  const placed = [];
  const loose = [];
  const scale = scaleOf(tables);
  for (const t of tables) {
    const shape = normShape(t.shape);
    const size = tableSize(shape, t.seats, scale);
    if (hasPos(t)) {
      const rec = { x: Number(t.pos_x), y: Number(t.pos_y), shape, rotation: normRotation(t.rotation), scale, auto: false };
      out.set(t.id, rec);
      placed.push({ ...rec, ...size });
    } else {
      loose.push({ t, shape, size });
    }
  }
  if (!loose.length) return out;

  const maxW = Math.max(...loose.map((l) => l.size.w));
  const maxH = Math.max(...loose.map((l) => l.size.h));
  const cols = Math.max(1, Math.floor(100 / (maxW * 1.04)));
  const rows = Math.max(1, Math.floor(100 / (maxH * 1.04)));
  const cells = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) cells.push({ x: ((i + 0.5) * 100) / cols, y: ((j + 0.5) * 100) / rows });
  }
  const free = (c) => !placed.some((p) => Math.abs(p.x - c.x) < (p.w + maxW) / 2 && Math.abs(p.y - c.y) < (p.h + maxH) / 2);
  const slots = cells.filter(free);
  loose.forEach((l, i) => {
    // zabrakło wolnych komórek: reszta w dolnym rzędzie (nakłada się, ale w trybie edycji da się je przeciągnąć)
    const c = slots[i] ?? { x: 10 + (((i - slots.length) * 17) % 80), y: 100 };
    const pos = clampCenter(c.x, c.y, l.shape, l.t.seats, scale);
    out.set(l.t.id, { ...pos, shape: l.shape, rotation: normRotation(l.t.rotation), scale, auto: true });
  });
  return out;
}

/** Ile miejsca na sali zajmuje stolik razem z obrotem (prostokąt otaczający, w procentach sali). */
function footprint(shape, seats, rotation, scale) {
  const { w, h } = tableSize(shape, seats, scale);
  if (shape === 'round') return { w, h };
  const a = (normRotation(rotation) * Math.PI) / 180;
  const sin = Math.abs(Math.sin(a)), cos = Math.abs(Math.cos(a));
  return { w: w * cos + (h / STAGE_ASPECT) * sin, h: w * STAGE_ASPECT * sin + h * cos };
}

const SPOT_STEP = 2.5;
const SPOT_GAP = 2;
const ROW_GAP = 3;       // odstęp między rzędami stolików
/**
 * Miejsce dla nowego stolika: pierwsze wolne od lewego górnego rogu, a na pełnej sali tam, gdzie zachodzi najmniej.
 * placed: [{ x, y, shape, seats, rotation }]
 */
export function freeSpot(placed, shape, seats, scale = 1) {
  const me = tableSize(shape, seats, scale);
  const others = placed.map((p) => ({ x: p.x, y: p.y, ...footprint(p.shape, p.seats, p.rotation, scale) }));
  let best = null;
  for (let y = me.h / 2 + SPOT_GAP; y <= 100 - me.h / 2 - ROW_GAP + 0.001; y += SPOT_STEP) {
    for (let x = me.w / 2 + SPOT_GAP; x <= 100 - me.w / 2 - SPOT_GAP + 0.001; x += SPOT_STEP) {
      let cover = 0;
      for (const p of others) {
        const dx = (p.w + me.w) / 2 + SPOT_GAP - Math.abs(p.x - x);
        const dy = (p.h + me.h) / 2 + ROW_GAP - Math.abs(p.y - y);
        if (dx > 0 && dy > 0) cover += dx * dy;
      }
      if (!cover) return { x, y };
      if (!best || cover < best.cover) best = { x, y, cover };
    }
  }
  return best ? { x: best.x, y: best.y } : clampCenter(50, 50, shape, seats, scale);
}

/**
 * Zmiana wielkości sali. Stoliki zostają w tych samych odstępach, a miejsca przybywa (albo ubywa) z prawej i od dołu.
 * Gdy po zmniejszeniu któryś by wystawał, ściskamy odstępy; gdy i to się nie mieści, oddaje null.
 * items: [{ id, x, y, shape, seats, rotation }] → Map id → { x, y }
 */
export function resizeRoom(items, from, to) {
  const box = (t) => footprint(t.shape, t.seats, t.rotation, to);
  const inside = (t, p) => { const s = box(t); return p.x - s.w / 2 >= -0.01 && p.x + s.w / 2 <= 100.01 && p.y - s.h / 2 >= -0.01 && p.y + s.h / 2 <= 100.01; };
  const moved = new Map(items.map((t) => [t.id, { x: (t.x * from) / to, y: (t.y * from) / to }]));
  if (items.every((t) => inside(t, moved.get(t.id)))) return moved;
  const squeezed = new Map(items.map((t) => [t.id, clampCenter(t.x, t.y, t.shape, t.seats, to)]));
  const hit = items.some((a, i) => items.slice(i + 1).some((b) => {
    const p = squeezed.get(a.id), q = squeezed.get(b.id), s = box(a), z = box(b);
    return Math.abs(p.x - q.x) < (s.w + z.w) / 2 && Math.abs(p.y - q.y) < (s.h + z.h) / 2 + ROW_GAP;
  }));
  return hit ? null : squeezed;
}

const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export { toMin as minutesOf };

/** Początek i koniec rezerwacji w minutach doby (koniec po północy = +1440). */
export function spanOf(r) {
  const start = toMin(r.start_time);
  let end = toMin(r.end_time);
  if (start === null || end === null) return null;
  if (end <= start) end += 1440;
  return { start, end };
}

/** Czy rezerwacja zajmuje ten stolik (także jako jeden z kilku zsuniętych). Baza bez 0010 nie zna table_ids. */
export const atTable = (r, t) => (Array.isArray(r.table_ids) ? r.table_ids.includes(t.id) : r.table_label === t.label);

/** Kto wszedł bez rezerwacji, nie mówi, na ile: koniec znamy tylko my (szacunek dla strony), więc piszemy, od kiedy siedzi. */
export const stayText = (r) => (r.source === 'walk_in' ? `od ${r.start_time}` : `${r.start_time}-${r.end_time}`);

/** Obsługa zaznaczyła, że siedzą: „Przyszli” albo ktoś bez rezerwacji, i nie kliknięto „Goście wyszli”. */
export const isSeated = (r) => r.status === 'confirmed' && !r.left_at && (Boolean(r.arrived_at) || r.source === 'walk_in');

/** Po ilu minutach od startu goście powinni już być (z zapowiedzianym spóźnieniem włącznie). */
export const lateAfter = (r, graceMin) => graceMin + (r.eta_min ?? 0);

/**
 * Trwająca rezerwacja, `after` minut od startu: 'waiting' (mają jeszcze czas), 'late' (powinni już być, zapytaj) albo 'seated'.
 * Gdy nikt nic nie kliknie, po czasie oczekiwania i ASK_MIN stolik sam robi się zajęty.
 */
export function presence(r, after, graceMin) {
  if (isSeated(r)) return 'seated';
  const wait = lateAfter(r, graceMin);
  return after < wait ? 'waiting' : after < wait + ASK_MIN ? 'late' : 'seated';
}

/** Ile miejsc przy tym stoliku zajmuje rezerwacja. Grupa przy zsuniętych stolikach wypełnia je po kolei. */
export function seatsUsed(r, table, tables) {
  let left = r.party_size;
  for (const t of tables.filter((x) => atTable(r, x))) {
    if (t.id === table.id) return Math.min(t.seats, Math.max(0, left));
    left -= t.seats;
  }
  return Math.min(table.seats, r.party_size);
}

export const DEFAULT_ROOM = 'Sala 1';
/** Sale w kolejności stolików: [{ name, tables }]. Stolik bez nazwy sali należy do pierwszej, domyślnej. */
export function roomsOf(tables) {
  const rooms = new Map();
  for (const t of tables) {
    const name = t.room || DEFAULT_ROOM;
    if (!rooms.has(name)) rooms.set(name, []);
    rooms.get(name).push(t);
  }
  return [...rooms].map(([name, list]) => ({ name, tables: list }));
}

/** Wpisana nazwa sali → nazwa sali, która już jest („ogródek” to ta sama sala co „Ogródek”). Nowa nazwa zostaje bez zmian. */
export function matchRoom(typed, tables) {
  const key = (s) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
  const text = (typed ?? '').trim().replace(/\s+/g, ' ');
  return [DEFAULT_ROOM, ...tables.map((t) => t.room).filter(Boolean)].find((name) => key(name) === key(text)) ?? text;
}

/**
 * „Będą za 10/15/30/45 min”: ile to minut od godziny rezerwacji (tak trzyma to baza) i która to godzina.
 * Po czasie liczymy od teraz: o 14:49 „30 min” przy rezerwacji na 14:00 znaczy 15:20, a nie 14:30.
 */
export function etaOptions(startMin, lateMin, steps = [10, 15, 30, 45]) {
  const base = Math.max(0, lateMin);
  return steps.map((step) => ({ step, eta: base > 0 ? Math.ceil((base + step) / 5) * 5 : step }))
    .filter(({ eta }) => eta <= 180)
    .map((o) => ({ ...o, at: startMin + o.eta }));
}

const RANK = { free: 0, reserved: 1, late: 2, seated: 3 };

/**
 * Stan każdego stolika o godzinie `at` (minuty doby, czas Warszawy).
 * Zwraca Map id → { state, next, rows }:
 *   state: 'free' | 'reserved' | 'late' | 'seated'
 *   next:  rezerwacja, która ten stan wywołała (do podpisu: godzina), albo null
 *   rows:  wszystkie rezerwacje stolika z tego dnia poza anulowanymi (do szczegółów po stuknięciu)
 * `live` = patrzymy na „teraz”: tylko wtedy pytamy, czy goście przyszli, i zakładamy, że siedzą (presence).
 * „Nie przyszedł” i anulowane nie zajmują stolika.
 */
export function tableStates(tables, rows, { at, live, graceMin, soon = SOON_MIN }) {
  const out = new Map();
  for (const t of tables) {
    const mine = rows.filter((r) => atTable(r, t) && r.status !== 'cancelled');
    let best = { state: 'free', next: null };
    for (const r of mine) {
      if (r.status !== 'confirmed' || r.left_at) continue;
      const span = spanOf(r);
      if (!span) continue;
      const contains = span.start <= at && at < span.end;
      const near = span.start > at && span.start - at <= soon;
      let state = 'free';
      if (contains) {
        const now = live ? presence(r, at - span.start, graceMin) : isSeated(r) ? 'seated' : 'waiting';
        state = now === 'waiting' ? 'reserved' : now;
      } else if (near) {
        state = 'reserved';
      }
      if (RANK[state] > RANK[best.state] || (state === best.state && state === 'reserved' && best.next && span.start < (spanOf(best.next)?.start ?? Infinity))) {
        best = { state, next: r };
      }
    }
    out.set(t.id, { ...best, rows: mine.sort((a, b) => (spanOf(a)?.start ?? 0) - (spanOf(b)?.start ?? 0)) });
  }
  return out;
}

/** Zmiany do wysłania do bazy: wszystkie stoliki z ich bieżącymi (także wyliczonymi) pozycjami. */
export function layoutPayload(draft) {
  return [...draft.entries()].map(([id, d]) => ({
    id, x: Math.round(d.x * 100) / 100, y: Math.round(d.y * 100) / 100, shape: d.shape, rotation: d.rotation, room_scale: d.scale ?? 1,
  }));
}
