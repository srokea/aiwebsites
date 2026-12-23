// "Najlepsza pora na telefon": z historii prob dzwonienia (lead_call_attempts) liczy, kiedy
// dana branza najczesciej odbiera. Czysta logika, bez bazy - testy w bestTime.test.js.
//
// Wejscie: wpisy { happened_at: "YYYY-MM-DDTHH:MM", outcome: "odebral" | "oddzwonic" | "nie" | "" }.
// Wpisy bez wyniku albo bez godziny sa pomijane (nie wiemy, czy ktos odebral / o ktorej).
// "Odebral" = odebral albo kazal oddzwonic (ktos byl po drugiej stronie).

const OUTCOMES = ["odebral", "oddzwonic", "nie"];
const PICKED = new Set(["odebral", "oddzwonic"]);

// pasma 2-godzinne 8-20; dni pon..niedz (0 = poniedzialek)
const BANDS = [8, 10, 12, 14, 16, 18].map((from) => ({ from, to: from + 2 }));
const DAY_SHORT = ["pn", "wt", "śr", "cz", "pt", "so", "nd"];

const PRIOR_STRENGTH = 8; // ile "wirtualnych prob" daje srednia z calej bazy (prior Bayesa)
const MIN_N = 12; // minimum prob w podpowiadanym oknie
const DEFAULT_PRIOR = 0.3;

// "2026-12-14T10:30" -> { day: 0..6 (pn=0), band: indeks w BANDS }, albo null
function bucketOf(happenedAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(happenedAt || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(d.getTime())) return null;
  const hour = Number(m[4]);
  const band = BANDS.findIndex((b) => hour >= b.from && hour < b.to);
  if (band < 0) return null;
  return { day: (d.getDay() + 6) % 7, band };
}

// Siatka dni x pasm: cells[day][band] = { n, x } (n prob z wynikiem, x odebranych)
function buildGrid(attempts) {
  const cells = DAY_SHORT.map(() => BANDS.map(() => ({ n: 0, x: 0 })));
  let n = 0;
  let x = 0;
  for (const a of attempts || []) {
    if (!OUTCOMES.includes(a.outcome)) continue;
    const b = bucketOf(a.happened_at);
    if (!b) continue;
    const cell = cells[b.day][b.band];
    cell.n++;
    n++;
    if (PICKED.has(a.outcome)) {
      cell.x++;
      x++;
    }
  }
  return { cells, n, x };
}

// wygladzona skutecznosc: (x + k*prior) / (n + k)
function smooth(x, n, prior, k = PRIOR_STRENGTH) {
  return (x + k * prior) / (n + k);
}

function pickupRate(grid) {
  return grid.n ? grid.x / grid.n : null;
}

// "pn", "wt-cz", "pn, śr" -> opis ciaglego zakresu dni
function dayRangeLabel(from, to) {
  if (from === to) return DAY_SHORT[from];
  if (to === from + 1) return `${DAY_SHORT[from]}, ${DAY_SHORT[to]}`;
  return `${DAY_SHORT[from]}-${DAY_SHORT[to]}`;
}

// Najlepsze okno = ciagly zakres dni x jedno pasmo, o najwyzszej WYGLADZONEJ skutecznosci,
// z co najmniej MIN_N probami. Zwraca { hint, window } albo { hint: "za mało danych", window: null }.
function recommend(grid, prior = DEFAULT_PRIOR) {
  let best = null;
  for (let b = 0; b < BANDS.length; b++) {
    for (let from = 0; from < DAY_SHORT.length; from++) {
      let n = 0;
      let x = 0;
      for (let to = from; to < DAY_SHORT.length; to++) {
        n += grid.cells[to][b].n;
        x += grid.cells[to][b].x;
        if (n < MIN_N) continue;
        const score = smooth(x, n, prior);
        const tie = best && Math.abs(score - best.score) <= 1e-9;
        const better = tie && (n > best.n || (n === best.n && to - from < best.to - best.from));
        if (!best || score > best.score + 1e-9 || better) {
          best = { score, n, x, from, to, band: b };
        }
      }
    }
  }
  if (!best) return { hint: "za mało danych", window: null };
  const rate = Math.round((best.x / best.n) * 100);
  const band = BANDS[best.band];
  return {
    hint: `najlepiej dzwonić: ${dayRangeLabel(best.from, best.to)} ${band.from}-${band.to} (odbiera ${rate}%, n=${best.n})`,
    window: { dayFrom: best.from, dayTo: best.to, bandFrom: band.from, bandTo: band.to, rate, n: best.n },
  };
}

// Pelny wynik dla branzy. prior = skutecznosc z wszystkich branz (gdy ich nie ma - DEFAULT_PRIOR).
function analyze(nicheAttempts, allAttempts) {
  const grid = buildGrid(nicheAttempts);
  const global = allAttempts ? buildGrid(allAttempts) : null;
  const prior = global && global.n >= MIN_N ? global.x / global.n : DEFAULT_PRIOR;
  const rec = recommend(grid, prior);
  return {
    ...rec,
    n: grid.n,
    // ile najwiecej prob jest o jednej porze i ile trzeba, zeby cokolwiek podpowiedziec
    most: Math.max(...BANDS.map((_, b) => grid.cells.reduce((sum, day) => sum + day[b].n, 0))),
    need: MIN_N,
    rate: pickupRate(grid),
    days: DAY_SHORT,
    bands: BANDS,
    cells: grid.cells.map((row) =>
      row.map((c) => ({ n: c.n, x: c.x, rate: c.n ? c.x / c.n : null, smoothed: smooth(c.x, c.n, prior) }))
    ),
  };
}

// Branza, a gdy ma za malo telefonow - wszystkie branze razem (scope mowi, co pokazujemy).
function analyzeWithFallback(nicheAttempts, allAttempts) {
  const niche = analyze(nicheAttempts, allAttempts);
  return niche.window ? { ...niche, scope: "niche" } : { ...analyze(allAttempts, allAttempts), scope: "all" };
}

// Firma: kiedy ta konkretna firma juz odebrala (najnowsze pierwsze), np. "cz 11:20".
function leadPickups(attempts, limit = 3) {
  return (attempts || [])
    .filter((a) => PICKED.has(a.outcome) && bucketOf(a.happened_at))
    .sort((a, b) => String(b.happened_at).localeCompare(String(a.happened_at)))
    .slice(0, limit)
    .map((a) => {
      const b = bucketOf(a.happened_at);
      return `${DAY_SHORT[b.day]} ${a.happened_at.slice(11, 16)}`;
    });
}

module.exports = { OUTCOMES, BANDS, DAY_SHORT, MIN_N, PRIOR_STRENGTH, bucketOf, buildGrid, smooth, recommend, analyze, analyzeWithFallback, leadPickups };
