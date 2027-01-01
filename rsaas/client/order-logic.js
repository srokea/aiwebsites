// RSaaS. Zamówienia jedzenia: menu, ceny i koszyk bez DOM-u i sieci (testy: rsaas/tests/order-logic.test.mjs).
// Kwoty w groszach. Cena z tego pliku jest tylko do pokazania gościowi: prawdziwą liczy baza z zapisanego menu.

export const MAX_LINES = 30;
export const MAX_QTY = 20;
export const NOTE_MAX = 140;

/** 3650 → „36,50 zł” */
export function formatPrice(grosze) {
  const n = Math.round(grosze);
  return `${Math.floor(n / 100)},${String(n % 100).padStart(2, '0')} zł`;
}

export function findItem(menu, id) {
  for (const category of menu.categories) {
    const item = category.items.find((i) => i.id === id);
    if (item) return item;
  }
  return null;
}

/** Da się zamówić: nie jest „tylko na miejscu” (dine) ani chwilowo wyłączone (off). */
export const orderable = (item) => Boolean(item) && !item.dine && !item.off;

/** Czy to samo menu. jsonb w bazie zmienia kolejność kluczy, więc zwykłe JSON.stringify nie wystarcza. */
export function sameMenu(a, b) {
  const sorted = (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

export function groupsOf(menu, item) {
  return (item.groups ?? []).filter((id) => menu.groups?.[id]).map((id) => ({ id, ...menu.groups[id] }));
}

/** Cena opcji dla rozmiaru pozycji albo null, gdy opcji w tym rozmiarze nie ma. */
export function optionPrice(option, size) {
  if (option.prices) return Number.isInteger(option.prices[size]) ? option.prices[size] : null;
  return Number.isInteger(option.price) ? option.price : null;
}

export function basePrice(item, size) {
  if (item.sizes) return item.sizes.find((s) => s.id === size)?.price ?? null;
  return Number.isInteger(item.price) ? item.price : null;
}

/**
 * Pozycja koszyka { item, size?, options: [id], qty, note? } → { ok, unit, total, name, sizeLabel, optionNames }
 * albo { ok: false }, gdy menu się zmieniło i tej pozycji nie da się już zamówić.
 */
export function priceLine(menu, line) {
  const bad = { ok: false };
  const item = findItem(menu, line?.item);
  if (!orderable(item)) return bad;
  if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > MAX_QTY) return bad;
  let unit = basePrice(item, line.size);
  if (unit === null || (!item.sizes && line.size)) return bad;

  const chosen = new Set(line.options ?? []);
  if (chosen.size !== (line.options ?? []).length) return bad;
  const optionNames = [];
  for (const group of groupsOf(menu, item)) {
    let count = 0;
    for (const option of group.options) {
      if (!chosen.has(option.id)) continue;
      const price = optionPrice(option, line.size);
      if (option.off || price === null) return bad;
      chosen.delete(option.id);
      count += 1;
      unit += price;
      optionNames.push(option.name);
    }
    if (count < group.min || count > group.max) return bad;
  }
  if (chosen.size) return bad;   // opcja, której ta pozycja nie ma
  return {
    ok: true, unit, total: unit * line.qty, name: item.name,
    sizeLabel: item.sizes?.find((s) => s.id === line.size)?.label ?? null, optionNames,
  };
}

/** Wyrzuca pozycje, których nie da się już zamówić. { lines, removed } */
export function cleanCart(menu, lines) {
  const kept = (Array.isArray(lines) ? lines : []).filter((l) => priceLine(menu, l).ok).slice(0, MAX_LINES);
  return { lines: kept, removed: (Array.isArray(lines) ? lines.length : 0) - kept.length };
}

const sameLine = (a, b) => a.item === b.item && (a.size ?? null) === (b.size ?? null) && (a.note ?? '') === (b.note ?? '')
  && [...a.options].sort().join() === [...b.options].sort().join();

/** Dokłada pozycję; taka sama zwiększa ilość. Zwraca nową listę albo null, gdy koszyk jest pełny. */
export function addLine(lines, line) {
  const at = lines.findIndex((l) => sameLine(l, line));
  if (at >= 0) {
    const qty = lines[at].qty + line.qty;
    return qty > MAX_QTY ? null : lines.map((l, i) => (i === at ? { ...l, qty } : l));
  }
  return lines.length >= MAX_LINES ? null : [...lines, line];
}

/**
 * Suma koszyka. fee: null = koszt dowozu nieznany (tryb pokazowy), wtedy nie wchodzi do sumy.
 * missing: ile brakuje do minimalnej kwoty dowozu.
 */
export function totals(menu, lines, { mode = 'pickup', delivery = null } = {}) {
  const subtotal = lines.reduce((sum, l) => sum + (priceLine(menu, l).total ?? 0), 0);
  const isDelivery = mode === 'delivery';
  const fee = isDelivery ? (delivery?.fee ?? null) : 0;
  const missing = isDelivery ? Math.max(0, (delivery?.min_total ?? 0) - subtotal) : 0;
  return { subtotal, fee, feeUnknown: isDelivery && fee === null, total: subtotal + (fee ?? 0), missing };
}

/** Ile tego dania jest w koszyku, osobno dla rozmiarów: „1 × 32 cm, 2 × 50 cm”, bez rozmiarów „2 szt.”, brak: pusty tekst. */
export function inCart(menu, lines, itemId) {
  const item = findItem(menu, itemId);
  const count = (size) => lines.reduce((n, l) => n + (l.item === itemId && (!size || l.size === size) ? l.qty : 0), 0);
  if (!item || !count()) return '';
  if (!item.sizes) return `${count()} szt.`;
  return item.sizes.filter((s) => count(s.id)).map((s) => `${count(s.id)} × ${s.label}`).join(', ');
}

export const countItems = (lines) => lines.reduce((n, l) => n + l.qty, 0);

/** 1 pozycja · 2 pozycje · 5 pozycji · 12 pozycji · 22 pozycje */
export function formatItems(n) {
  if (n === 1) return '1 pozycja';
  const last = n % 10;
  const two = n % 100;
  return `${n} ${last >= 2 && last <= 4 && !(two >= 12 && two <= 14) ? 'pozycje' : 'pozycji'}`;
}

/** Godziny co 15 minut na dziś: od teraz + przygotowanie do zamknięcia. Używa tego tylko tryb pokazowy. */
export function timesToday(entry, now, prep) {
  if (!entry) return [];
  const [opens, closes] = entry;
  const first = Math.ceil(Math.max(now + prep, opens + prep) / 15) * 15;
  const out = [];
  for (let m = first; m <= closes - 15; m += 15) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}
