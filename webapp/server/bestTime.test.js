// npm test (node --test)
const test = require("node:test");
const assert = require("node:assert/strict");
const { bucketOf, buildGrid, smooth, recommend, analyze, analyzeWithFallback, leadPickups } = require("./bestTime");

// 2026-12-14 to poniedzialek
const at = (day, hour, outcome) => ({
  happened_at: `2026-12-${String(14 + day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:15`,
  outcome,
});
const many = (day, hour, picked, missed) => [
  ...Array.from({ length: picked }, () => at(day, hour, "odebral")),
  ...Array.from({ length: missed }, () => at(day, hour, "nie")),
];

test("bucketOf: dzien tygodnia (pn=0) i pasmo godzin", () => {
  assert.deepEqual(bucketOf("2026-12-14T10:30"), { day: 0, band: 1 });
  assert.deepEqual(bucketOf("2026-12-20T19:59"), { day: 6, band: 5 });
  assert.equal(bucketOf("2026-12-14T07:59"), null); // przed 8
  assert.equal(bucketOf("2026-12-14"), null); // bez godziny
  assert.equal(bucketOf("śmieci"), null);
});

test("buildGrid pomija wpisy bez wyniku, liczy oddzwonic jako odebral", () => {
  const g = buildGrid([at(1, 10, "odebral"), at(1, 10, "oddzwonic"), at(1, 10, "nie"), at(1, 10, ""), at(1, 10, undefined)]);
  assert.equal(g.n, 3);
  assert.equal(g.x, 2);
  assert.deepEqual(g.cells[1][1], { n: 3, x: 2 });
});

test("smooth: mala proba ciagnie do priora, duza do wlasnej skutecznosci", () => {
  assert.ok(Math.abs(smooth(1, 1, 0.3) - (1 + 8 * 0.3) / 9) < 1e-9);
  assert.ok(smooth(1, 1, 0.3) < 0.5); // 1/1 nie daje 100%
  assert.ok(smooth(80, 100, 0.3) > 0.7);
});

test("za malo danych", () => {
  const r = recommend(buildGrid(many(1, 10, 5, 3)));
  assert.equal(r.hint, "za mało danych");
  assert.equal(r.window, null);
  assert.equal(analyze([], []).hint, "za mało danych");
});

test("branza bez danych bierze wszystkie branze, a bez niczego mowi, ile brakuje", () => {
  const all = [...many(1, 10, 9, 5), ...many(3, 16, 2, 8)];
  const r = analyzeWithFallback(all.slice(0, 3), all);
  assert.deepEqual([r.scope, r.n, r.window.bandFrom, r.window.rate], ["all", 24, 10, 64]);
  assert.equal(analyzeWithFallback(all, all).scope, "niche");
  const few = many(1, 10, 2, 2);
  const none = analyzeWithFallback(few, [...few, ...many(4, 11, 1, 0)]);
  assert.deepEqual([none.window, none.most, none.need], [null, 5, 12]);
});

test("podpowiedz: najlepsze okno wt, śr 10-12", () => {
  const attempts = [
    ...many(1, 10, 5, 5), // wt 10-12: 50%
    ...many(2, 11, 4, 4), // sr 10-12: 50%
    ...many(3, 10, 4, 6), // cz 10-12: 40%
    ...many(0, 14, 1, 14), // pn 14-16: slabo
    ...many(4, 16, 1, 9), // pt 16-18: slabo
  ];
  const r = analyze(attempts, attempts);
  assert.match(r.hint, /^najlepiej dzwonić: wt, śr 10-12 \(odbiera 50%, n=18\)$/);
  assert.equal(r.window.bandFrom, 10);
  assert.equal(r.window.dayFrom, 1);
  assert.equal(r.window.dayTo, 2);
});

test("wygladzenie: 3/3 w jednym oknie nie wygrywa z solidnym 40/100", () => {
  const attempts = [...many(0, 8, 3, 0), ...many(2, 14, 40, 60)];
  const r = recommend(buildGrid(attempts), 0.3);
  // okno pn 8-10 ma n=3 < MIN_N, wiec odpada
  assert.equal(r.window.bandFrom, 14);
});

test("leadPickups: kiedy firma odbierala", () => {
  assert.deepEqual(leadPickups([at(3, 11, "odebral"), at(0, 9, "nie"), at(1, 10, "odebral")]), ["cz 11:15", "wt 10:15"]);
  assert.deepEqual(leadPickups([at(0, 9, "nie")]), []);
});
