import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice, priceLine, cleanCart, addLine, totals, formatItems, inCart, timesToday, MAX_LINES } from '../client/order-logic.js';
import { menuHtml } from '../client/menu-html.js';

const menu = {
  categories: [{ id: 'a', name: 'A', items: [
    { id: 'piz', name: 'Pizza', desc: 'ser', sizes: [{ id: '26', label: '26 cm', price: 2800 }, { id: '50', label: '50 cm', price: 7000 }], groups: ['sk'] },
    { id: 'sho', name: 'Shoarma', price: 4250, groups: ['mieso'] },
    { id: 'lody', name: 'Lody', price: 1900, groups: [], dine: true },
    { id: 'brak', name: 'Brak', price: 1900, groups: [], off: true },
  ] }],
  groups: {
    sk: { name: 'Składniki', min: 0, max: 2, options: [{ id: 'ser', name: 'ser', prices: { 26: 700, 50: 1500 } }, { id: 'sos', name: 'sos', price: 300 }, { id: 'maly', name: 'mały', prices: { 26: 100 } }] },
    mieso: { name: 'Mięso', min: 1, max: 1, options: [{ id: 'd', name: 'drób', price: 0 }, { id: 'w', name: 'wieprz', price: 0, off: true }] },
  },
};
const L = (o) => ({ options: [], qty: 1, ...o });

test('cena: rozmiar, opcje, ilość', () => {
  assert.equal(priceLine(menu, L({ item: 'piz', size: '26' })).total, 2800);
  const r = priceLine(menu, L({ item: 'piz', size: '50', options: ['ser', 'sos'], qty: 2 }));
  assert.equal(r.total, (7000 + 1500 + 300) * 2);
  assert.deepEqual(r.optionNames, ['ser', 'sos']);
});

test('odrzuca to, czego nie da się zamówić', () => {
  for (const l of [
    { item: 'nie-ma' }, { item: 'piz' }, { item: 'piz', size: '32' }, { item: 'piz', size: '26', qty: 0 }, { item: 'piz', size: '26', qty: 1.5 },
    { item: 'piz', size: '26', options: ['ser', 'sos', 'maly'] }, { item: 'piz', size: '50', options: ['maly'] }, { item: 'piz', size: '26', options: ['ser', 'ser'] },
    { item: 'piz', size: '26', options: ['d'] }, { item: 'sho' }, { item: 'sho', options: ['w'] }, { item: 'sho', size: '26', options: ['d'] }, { item: 'lody' }, { item: 'brak' },
  ]) assert.equal(priceLine(menu, L(l)).ok, false, JSON.stringify(l));
  assert.equal(priceLine(menu, L({ item: 'sho', options: ['d'] })).total, 4250);
});

test('koszyk: łączy takie same, pilnuje limitów, czyści nieaktualne', () => {
  let lines = addLine([], L({ item: 'piz', size: '26', options: ['ser', 'sos'] }));
  lines = addLine(lines, L({ item: 'piz', size: '26', options: ['sos', 'ser'], qty: 2 }));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].qty, 3);
  assert.equal(addLine(lines, L({ item: 'piz', size: '26', options: ['ser', 'sos'], qty: 18 })), null);
  assert.equal(addLine(lines, L({ item: 'piz', size: '26', note: 'bez sera' })).length, 2);
  const full = Array.from({ length: MAX_LINES }, (_, i) => L({ item: 'piz', size: '26', note: `n${i}` }));
  assert.equal(addLine(full, L({ item: 'sho', options: ['d'] })), null);
  assert.deepEqual(cleanCart(menu, [L({ item: 'lody' }), L({ item: 'piz', size: '26' })]), { lines: [L({ item: 'piz', size: '26' })], removed: 1 });
  assert.deepEqual(cleanCart(menu, 'śmieci'), { lines: [], removed: 0 });
});

test('to samo danie w dwóch rozmiarach: osobne pozycje i osobny napis', () => {
  let lines = addLine([], L({ item: 'piz', size: '50' }));
  lines = addLine(lines, L({ item: 'piz', size: '26', qty: 2 }));
  lines = addLine(lines, L({ item: 'piz', size: '26', options: ['ser'] }));
  lines = addLine(lines, L({ item: 'sho', options: ['d'] }));
  assert.equal(lines.length, 4);
  assert.equal(inCart(menu, lines, 'piz'), '3 × 26 cm, 1 × 50 cm');
  assert.equal(inCart(menu, lines, 'sho'), '1 szt.');
  assert.equal(inCart(menu, lines, 'lody'), '');
  assert.equal(inCart(menu, lines, 'nie-ma'), '');
});

test('ilustracja kategorii: tylko gdy jest, adres przechodzi przez escape', () => {
  const html = menuHtml({ categories: [{ id: 'a', name: 'A', items: [] }, { id: 'b', name: 'B', items: [] }], groups: {} }, { art: (id) => (id === 'a' ? 'x".svg' : null) });
  assert.equal(html.split('<img').length, 2);
  assert.ok(html.includes('src="x&quot;.svg"'));
});

test('sumy: dowóz, minimum, nieznany koszt', () => {
  const lines = [L({ item: 'piz', size: '26' })];
  assert.equal(totals(menu, lines).total, 2800);
  const t = totals(menu, lines, { mode: 'delivery', delivery: { fee: 800, min_total: 4000 } });
  assert.deepEqual([t.total, t.missing], [3600, 1200]);
  const u = totals(menu, lines, { mode: 'delivery', delivery: { fee: null, min_total: null } });
  assert.deepEqual([u.total, u.feeUnknown, u.missing], [2800, true, 0]);
});

test('napisy i godziny', () => {
  assert.equal(formatPrice(3650), '36,50 zł');
  assert.equal(formatPrice(5), '0,05 zł');
  assert.deepEqual([1, 2, 5, 12, 22].map(formatItems), ['1 pozycja', '2 pozycje', '5 pozycji', '12 pozycji', '22 pozycje']);
  assert.deepEqual(timesToday([720, 1320], 1230, 45), ['21:15', '21:30', '21:45']);
  assert.equal(timesToday([720, 1320], 480, 45)[0], '12:45');
  assert.deepEqual(timesToday(null, 480, 45), []);
});

test('karta HTML nie przepuszcza znaczników z menu', () => {
  const html = menuHtml({ categories: [{ id: 'x', name: '<b>', items: [{ id: 'q"', name: '<img src=x onerror=1>', desc: '"', price: 100 }] }], groups: {} });
  assert.ok(!html.includes('<img') && !html.includes('<b>') && html.includes('q&quot;'));
});

test('sameMenu: kolejność kluczy bez znaczenia, zmiana ceny i kolejności dań ma znaczenie', async () => {
  const { sameMenu } = await import('../client/order-logic.js');
  const a = { categories: [{ id: 'x', items: [{ id: 'a', price: 1 }, { id: 'b', price: 2 }] }] };
  assert.ok(sameMenu(a, { categories: [{ items: [{ price: 1, id: 'a' }, { price: 2, id: 'b' }], id: 'x' }] }));
  assert.ok(!sameMenu(a, { categories: [{ id: 'x', items: [{ id: 'a', price: 9 }, { id: 'b', price: 2 }] }] }));
  assert.ok(!sameMenu(a, { categories: [{ id: 'x', items: [{ id: 'b', price: 2 }, { id: 'a', price: 1 }] }] }));
});
