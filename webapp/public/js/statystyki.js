// Statystyki: cztery pytania zamiast tabel - co wychodzi z telefonow, jak idzie miesiac po miesiacu,
// jakie progi juz sa za nami i kto ilu klientow wydzwonil. Dane = surowe zdarzenia z
// /api/stats/history (telefon, dopiecie, Meet); wszystko liczone tutaj.

const fmtDate = (ms) => new Date(ms).toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" });
const num = (n) => n.toLocaleString("pl-PL");
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "");
const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const clientsWord = (n) => plural(n, "klient", "klientów", "klientów");
const callsWord = (n) => plural(n, "telefon", "telefony", "telefonów");
const FALLBACK_COLORS = ["#6090e0", "#cc7d44"];

let data = null; // { callers, calls: [ms, osoba, odebrany], deals: [ms, osoba], meets: [termin, osoba] }
let scope = "all"; // "all" albo indeks osoby

// ---------- kolory serii ----------
// Kolor osoby z appki (users.color), ale z jasnoscia przycieta do pasma czytelnego na ciemnym tle
// (OKLCH L 0.50-0.66) - ten sam odcien, wiec osoba zostaje "swoim" kolorem; zbyt jasny pomaranczowy
// zlewal sie z tekstem. Konwersja sRGB <-> OKLab (Ottosson).
function chartColor(hex, i) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return FALLBACK_COLORS[i % FALLBACK_COLORS.length];
  const n = parseInt(m[1], 16);
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  let L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  L = Math.min(0.66, Math.max(0.5, L));
  const l2 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m2 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s2 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const out = (c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${out(4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2)}${out(-1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2)}${out(-0.0041960863 * l2 - 0.7034186147 * m2 + 1.707614701 * s2)}`;
}

// ---------- obliczenia ----------

const inScope = (who) => scope === "all" || who === scope;
const scopedCalls = () => data.calls.filter((c) => inScope(c[1]));
const scopedDeals = () => data.deals.filter((d) => inScope(d[1]));
const scopedMeets = () => data.meets.map((m) => [new Date(m[0]).getTime(), m[1]]).filter((m) => inScope(m[1]) && m[0] <= Date.now()); // termin juz minal
const scopeColor = () => (scope === "all" ? "var(--app)" : chartColor(data.callers[scope].color, scope));

// dla listy calli (posortowanej) i dopiec: ile dopietych bylo do chwili n-tego callu (n od 1)
function dealsAtEachCall(calls, deals) {
  const out = new Array(calls.length);
  let j = 0;
  for (let i = 0; i < calls.length; i++) {
    while (j < deals.length && deals[j][0] <= calls[i][0]) j++;
    out[i] = j;
  }
  return out;
}

function renderScope() {
  document.getElementById("st-scope").innerHTML = [["all", "Razem"], ...data.callers.map((c, i) => [i, c.name])]
    .map(([v, label]) => `<button type="button" data-s="${v}" aria-pressed="${v === scope}">${escapeHtml(label)}</button>`)
    .join("");
}

// wiersze "nazwa - pasek - liczba"; pasek zawsze wzgledem najwiekszej wartosci
function barRows(rows, color) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return `<div class="st-bars">${rows
    .map(
      (r) => `<div class="st-bar-row">
        <span class="st-bar-lbl">${r.dot ? `<i style="background:${r.dot}"></i>` : ""}${escapeHtml(r.label)}</span>
        <span class="st-bar"><i${r.n ? "" : ` class="is-zero"`} style="width:${(r.n / max) * 100}%; background:${r.color || color}"></i></span>
        <span class="st-bar-num"><b>${num(r.n)}</b>${r.note ? `<small>${escapeHtml(r.note)}</small>` : ""}</span>
      </div>`
    )
    .join("")}</div>`;
}

// ---------- 1. od telefonu do klienta ----------

function renderFunnel() {
  const calls = scopedCalls().length;
  const answered = scopedCalls().filter((c) => c[2]).length;
  const meets = scopedMeets().length;
  const deals = scopedDeals().length;
  const every = (n) => (n ? `co ${num(Math.round(calls / n))}. telefon` : "");
  const el = document.getElementById("st-funnel");
  if (!calls) {
    el.innerHTML = `<div class="networth-empty">Nie ma jeszcze żadnych telefonów.</div>`;
    return;
  }
  el.innerHTML = `
    <p class="st-lead">${deals ? `Co <b>${num(Math.round(calls / deals))}.</b> telefon kończy się klientem` : "Jeszcze żaden telefon nie skończył się klientem"}</p>
    ${barRows(
      [
        { label: "Telefony", n: calls, note: `od ${fmtDate(scopedCalls()[0][0])}` },
        { label: "Ktoś odebrał", n: answered, note: `${pct(answered, calls)} telefonów` },
        { label: "Odbyte spotkania", n: meets, note: every(meets) },
        { label: "Nowi klienci", n: deals, note: every(deals) },
      ],
      scopeColor()
    )}`;
}

// ---------- 2. miesiac po miesiacu: dwa osobne wykresy, bo telefony i klienci to inna skala ----------

const MONTHS_SHOWN = 12;
const monthKey = (ms) => {
  const d = new Date(ms);
  return d.getFullYear() * 12 + d.getMonth();
};

function renderMonths() {
  const el = document.getElementById("st-months");
  const calls = scopedCalls();
  const deals = scopedDeals();
  if (!calls.length) {
    el.innerHTML = `<div class="networth-empty">Pojawi się po pierwszych telefonach.</div>`;
    return;
  }
  const last = monthKey(Date.now());
  const first = Math.max(last - MONTHS_SHOWN + 1, Math.min(last - 2, monthKey(calls[0][0])));
  const months = [];
  for (let k = first; k <= last; k++) {
    months.push({
      name: new Date(Math.floor(k / 12), k % 12, 1).toLocaleDateString("pl-PL", { month: "short" }),
      full: new Date(Math.floor(k / 12), k % 12, 1).toLocaleDateString("pl-PL", { month: "long", year: "numeric" }),
      year: k % 12 === 0 || k === first ? Math.floor(k / 12) : "",
      calls: calls.filter((c) => monthKey(c[0]) === k).length,
      deals: deals.filter((d) => monthKey(d[0]) === k).length,
      now: k === last,
    });
  }
  const chart = (title, key) => {
    const max = Math.max(1, ...months.map((m) => m[key]));
    return `<div class="st-cols-wrap"><h3>${title}</h3><div class="st-cols">${months
      .map(
        (m) => `<div class="st-col${m.now ? " is-now" : ""}" title="${m.full}: ${m[key]}">
          <span class="st-col-plot"><b>${m[key] || ""}</b><i style="--v:${m[key] / max}; background:${m[key] ? scopeColor() : "rgba(255,255,255,0.08)"}"></i></span>
          <span class="st-col-lbl">${m.name}<small>${m.year}</small></span>
        </div>`
      )
      .join("")}</div></div>`;
  };
  el.innerHTML = chart("Telefony", "calls") + chart("Nowi klienci", "deals");
}

// ---------- 3. kamienie milowe: zdobyte progi i ile brakuje do nastepnego ----------

const MILESTONES = [10, 50, 100, 250, 500, 1000, 2000, 3000, 5000, 7500, 10000];

function renderMiles() {
  const calls = scopedCalls();
  const at = dealsAtEachCall(calls, scopedDeals());
  const done = MILESTONES.filter((m) => m <= calls.length);
  const next = MILESTONES.find((m) => m > calls.length);
  const medal = (n, share) => `<span class="st-medal${share < 1 ? " is-next" : ""}" style="--share:${share * 360}deg"><b>${num(n)}</b></span>`;
  document.getElementById("st-miles").innerHTML =
    done
      .slice(-4)
      .map(
        (n) => `<div class="st-mile">${medal(n, 1)}<strong>${num(n)} ${callsWord(n)}</strong><span>${at[n - 1] ? `${num(at[n - 1])} ${clientsWord(at[n - 1])}` : "jeszcze bez klienta"}</span><small>${fmtDate(calls[n - 1][0])}</small></div>`
      )
      .join("") +
    (next ? `<div class="st-mile">${medal(next, calls.length / next)}<strong>Następny próg</strong><span>${plural(next - calls.length, "brakuje", "brakują", "brakuje")} ${num(next - calls.length)} ${callsWord(next - calls.length)}</span></div>` : "");
}

// ---------- wykres: klienci przy n-tym telefonie, osobna linia na osobe ----------

// geometria z szerokosci kontenera (viewBox = piksele), zeby napisy nie malaly na telefonie
function geometry(host) {
  const w = Math.max(300, Math.min(680, Math.round(host.clientWidth || 680)));
  const h = w < 500 ? 200 : 226;
  return { x0: 34, x1: w - 78, y0: 14, y1: h - 30, w, h };
}

function niceStep(max, target = 5) {
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) || mag * 10;
}

// Gladka linia przez punkty, ktora nigdy nie opada ani nie przeskakuje wartosci (monotoniczna, Fritsch-Carlson)
function smoothPath(pts) {
  const n = pts.length;
  if (n < 3) return pts.map(([x, y], i) => `${i ? "L" : "M"} ${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const slope = pts.slice(1).map(([x, y], i) => (y - pts[i][1]) / (x - pts[i][0]));
  const m = pts.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M ${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < n; i++) {
    const h = (pts[i][0] - pts[i - 1][0]) / 3;
    d += ` C ${(pts[i - 1][0] + h).toFixed(1)},${(pts[i - 1][1] + m[i - 1] * h).toFixed(1)} ${(pts[i][0] - h).toFixed(1)},${(pts[i][1] - m[i] * h).toFixed(1)} ${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}`;
  }
  return d;
}

function renderChart() {
  const host = document.getElementById("st-plot");
  const series = data.callers.map((c, i) => {
    const calls = data.calls.filter((x) => x[1] === i);
    const deals = data.deals.filter((x) => x[1] === i);
    return { i, name: c.name, color: chartColor(c.color, i), calls, at: dealsAtEachCall(calls, deals) };
  });
  document.getElementById("st-legend").innerHTML = series
    .map((s) => `<span class="st-legend-item${scope !== "all" && scope !== s.i ? " is-muted" : ""}"><span class="st-swatch" style="background:${s.color}"></span>${escapeHtml(s.name)}</span>`)
    .join("");

  const maxCalls = Math.max(0, ...series.map((s) => s.calls.length));
  for (const s of series) s.total = data.deals.filter((x) => x[1] === s.i).length;
  if (!maxCalls) {
    host.innerHTML = `<div class="networth-empty">Wykres pojawi się po pierwszych telefonach.</div>`;
    return;
  }
  const maxDeals = Math.max(1, ...series.map((s) => s.total));
  const { x0, x1, y0, y1, w, h } = geometry(host);
  const X = (n) => x0 + (n / maxCalls) * (x1 - x0);
  const Y = (v) => y1 - (v / maxDeals) * (y1 - y0);

  let grid = "";
  const yStep = Math.max(1, niceStep(maxDeals, 4));
  for (let v = 0; v <= maxDeals; v += yStep) {
    grid += `<line x1="${x0}" y1="${Y(v).toFixed(1)}" x2="${x1}" y2="${Y(v).toFixed(1)}" class="nw-grid"/>`;
    grid += `<text x="${x0 - 6}" y="${Y(v).toFixed(1)}" class="nw-ylabel">${v}</text>`;
  }
  const xStep = niceStep(maxCalls, 5);
  for (let n = 0; n <= maxCalls; n += xStep) {
    grid += `<text x="${X(n).toFixed(1)}" y="${h - 6}" class="nw-xlabel">${n}</text>`;
  }

  // muted = inna osoba niz wybrana (emfaza zamiast przemalowania - kolor zostaje przy osobie)
  const order = [...series].sort((a, b) => (a.i === scope) - (b.i === scope));
  let lines = "";
  let labels = "";
  for (const s of order) {
    if (!s.calls.length) continue;
    const muted = scope !== "all" && scope !== s.i;
    // punkt przy kazdym telefonie, po ktorym przybyl klient; miedzy nimi gladko
    const pts = [[X(0), Y(0)]];
    let prev = 0;
    s.at.forEach((v, k) => {
      if (v !== prev) pts.push([X(k + 1), Y(v)]);
      prev = v;
    });
    prev = s.total;
    const end = [X(s.calls.length), Y(s.total)];
    if (pts.at(-1)[0] === end[0]) pts.pop();
    pts.push(end);
    const d = smoothPath(pts);
    if (!muted) lines += `<path d="${d} L ${end[0].toFixed(1)},${y1} L ${x0},${y1} Z" class="st-area" style="fill:${s.color}"/>`;
    lines += `<path d="${d}" class="st-line${muted ? " is-muted" : ""}" style="stroke:${muted ? "var(--muted-soft)" : s.color}"/>`;
    const ex = X(s.calls.length);
    const ey = Y(prev);
    if (!muted) {
      lines += `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="5" class="st-end" style="fill:${s.color}"/>`;
      labels += `<text x="${(ex + 8).toFixed(1)}" y="${ey.toFixed(1)}" class="st-endlabel">${escapeHtml(s.name)} · ${prev}</text>`;
    }
  }

  host.innerHTML = `
    <svg class="nw-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Liczba klientów przy kolejnych telefonach, każda osoba osobno">
      ${grid}${lines}${labels}
      <line class="nw-cross" id="st-cross" x1="0" y1="${y0}" x2="0" y2="${y1}" style="display:none"/>
      <rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="transparent" id="st-hit"/>
    </svg>
    <div class="nw-tip st-tip" id="st-tip" hidden></div>`;

  const svg = host.querySelector("svg");
  const cross = host.querySelector("#st-cross");
  const tip = host.querySelector("#st-tip");
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const svgX = ((e.clientX - r.left) / r.width) * w;
    const n = Math.max(1, Math.min(maxCalls, Math.round(((svgX - x0) / (x1 - x0)) * maxCalls)));
    cross.setAttribute("x1", X(n));
    cross.setAttribute("x2", X(n));
    cross.style.display = "";
    const rows = series
      .filter((s) => s.calls.length)
      .map((s) => {
        const val = n <= s.calls.length ? `klienci: <b>${s.at[n - 1]}</b> · ${fmtDate(s.calls[n - 1][0])}` : `dopiero ${s.calls.length}`;
        return `<span class="st-tip-row"><span class="st-swatch" style="background:${s.color}"></span>${escapeHtml(s.name)}: ${val}</span>`;
      })
      .join("");
    tip.hidden = false;
    tip.innerHTML = `<span class="nw-tip-k">${n}. telefon</span>${rows}`;
    tip.style.left = `${Math.max(14, Math.min(80, (X(n) / w) * 100))}%`;
  };
  const hit = host.querySelector("#st-hit");
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerdown", move);
  hit.addEventListener("pointerleave", () => {
    cross.style.display = "none";
    tip.hidden = true;
  });
}

function renderAll() {
  renderScope();
  renderFunnel();
  renderMonths();
  renderMiles();
  renderChart();
}

// ---------- karty NFC ----------

let nfc = null;
let cards = null;
let mapStatuses = [];

function renderNfc() {
  const won = nfc.byStatus.dopiete || 0;
  const top = [...cards].filter((c) => c.scan_count).sort((a, b) => b.scan_count - a.scan_count).slice(0, 6);
  const color = "#2fd3a2";
  document.getElementById("st-nfc").innerHTML = `
    <div class="st-head"><div class="section-title">Karty NFC</div></div>
    <div class="st-card st-hero">
      <p class="st-lead">${won ? `Co <b>${num(Math.round(nfc.done / won))}.</b> odwiedzona firma bierze kartę` : "Jeszcze nikt nie wziął karty"}</p>
      <p class="st-sub">Odwiedzone ${num(nfc.done)} z ${num(nfc.points)} firm na mapie</p>
      ${barRows(mapStatuses.map((s) => ({ label: s.label, n: nfc.byStatus[s.value] || 0, dot: s.color, color: s.color })), color)}
    </div>
    <div class="st-card">
      <h2>Które karty są używane</h2>
      ${
        top.length
          ? `<p class="st-sub">Razem ${num(nfc.scans)} przyłożeń telefonu, z tego ${num(nfc.clicks)} przeszło do opinii (${pct(nfc.clicks, nfc.scans)}).</p>
             ${barRows(top.map((c) => ({ label: c.business_name, n: c.scan_count, note: `do opinii: ${c.click_count}` })), color)}`
          : `<p class="st-sub">Nikt jeszcze nie przyłożył telefonu do żadnej karty.</p>`
      }
    </div>`;
}

async function renderRestaurants() {
  const el = document.getElementById("st-restauracje");
  try {
    const { items, statuses } = await api.get("/api/restaurants");
    const live = items.filter((r) => r.status === "dziala").length;
    el.innerHTML = `
    <div class="st-head"><div class="section-title">Restauracje</div></div>
    <div class="st-card st-hero">
      <p class="st-lead">${live ? `<b>${num(live)}</b> ${live === 1 ? "lokal przyjmuje" : "lokale przyjmują"} rezerwacje u nas` : "Jeszcze żaden lokal nie wystartował"}</p>
      ${barRows(statuses.map((s) => ({ label: s.label, n: items.filter((r) => r.status === s.value).length, dot: s.color, color: s.color })), "#f2b04a")}
    </div>`;
  } catch (err) {
    el.innerHTML = `<div class="empty-state">Nie udało się wczytać restauracji: ${escapeHtml(err.message)}</div>`;
  }
}

// przelacznik pod tytulem: Wszystko albo jedna aplikacja
async function renderApp() {
  const app = currentApp();
  const on = (a) => app === "all" || app === a;
  for (const { value } of APP_VIEWS) document.getElementById(`st-${value}`).hidden = !on(value);
  if (on("restauracje")) renderRestaurants();
  if (on("coldcall") && data) renderChart(); // szerokosc wykresu liczy sie dopiero, gdy jest widoczny
  if (!on("nfc")) return;
  try {
    if (!nfc) {
      const [n, c, m] = await Promise.all([api.get("/api/nfc"), api.get("/api/reviews"), api.get("/api/map")]);
      nfc = n;
      cards = c;
      mapStatuses = m.statuses;
    }
    renderNfc();
  } catch (err) {
    document.getElementById("st-nfc").innerHTML = `<div class="empty-state">Nie udało się wczytać kart: ${escapeHtml(err.message)}</div>`;
  }
}
document.addEventListener("appchange", renderApp);

// ---------- zdarzenia ----------

document.getElementById("st-scope").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-s]");
  if (!b) return;
  scope = b.dataset.s === "all" ? "all" : Number(b.dataset.s);
  renderAll();
});
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => data && renderChart(), 150);
});

(async () => {
  try {
    data = await api.get("/api/stats/history");
    renderAll();
  } catch (err) {
    document.getElementById("st-funnel").innerHTML = `<div class="networth-empty">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
  }
  renderApp();
})();
