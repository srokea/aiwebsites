// #7 - widok kalendarza. Dzien, w ktorym cos jest, ma kolorowe tlo (czerwone = Google Meet,
// niebieskie = oddzwonienie, fioletowe = same przypomnienia) i kropki na dole, po jednej na pozycje. Po prawej wybrany dzien,
// po lewej najwazniejsze z calego miesiaca. Dane: GET /api/calendar?month=YYYY-MM (wszystkie nisze).

const WEEKDAYS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const gridEl = document.getElementById("cal-grid");
const monthEl = document.getElementById("cal-month");
const detailEl = document.getElementById("cal-day-detail");

const now = new Date();
const state = { year: now.getFullYear(), month: now.getMonth(), selected: "", mine: false };
let late = []; // zalegle telefony z wyswietlanego miesiaca
let byDate = new Map(); // "YYYY-MM-DD" -> { meets, callbacks, items: [] }

const pad = (n) => String(n).padStart(2, "0");
// (api.js ma juz globalne isoDay(Date) - tu wersja z (rok, miesiac, dzien), inna nazwa)
const dayIso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = dayIso(now.getFullYear(), now.getMonth(), now.getDate());
const LATE = "zalegle"; // zamiast dnia: lista wszystkich zaleglych
state.selected = todayIso; // wchodzac do kalendarza od razu widac, co jest dzisiaj
const wantedDay = new URLSearchParams(location.search).get("dzien"); // link z dzwonka i od Claude
if (/^\d{4}-\d{2}-\d{2}$/.test(wantedDay || "")) {
  state.selected = wantedDay;
  state.year = Number(wantedDay.slice(0, 4));
  state.month = Number(wantedDay.slice(5, 7)) - 1;
}

function fmtDatePl(iso) {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" });
}

const shortDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("pl-PL", { day: "numeric", month: "short" });

async function load() {
  const month = `${state.year}-${pad(state.month + 1)}`;
  monthEl.textContent = new Date(state.year, state.month, 1).toLocaleDateString("pl-PL", { month: "long", year: "numeric" });
  byDate = new Map();
  try {
    const { items } = await api.get(`/api/calendar?month=${month}${state.mine && currentUser ? `&caller=${encodeURIComponent(currentUser.display_name)}` : ""}`);
    for (const it of items) {
      if (!byDate.has(it.date)) byDate.set(it.date, { meets: 0, callbacks: 0, reminders: 0, items: [] });
      const bucket = byDate.get(it.date);
      bucket.items.push(it);
      if (it.kind === "meet") bucket.meets++;
      else if (it.kind === "reminder") bucket.reminders++;
      else bucket.callbacks++;
    }
  } catch (err) {
    gridEl.innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
    return;
  }
  renderGrid();
  renderMonthSummary();
  if (state.selected === LATE && late.length) renderDetail(LATE);
  else if (state.selected && state.selected.slice(0, 7) === month) renderDetail(state.selected);
  else detailEl.innerHTML = `<div class="empty-state">Wybierz dzień, żeby zobaczyć szczegóły.</div>`;
}

function renderGrid() {
  const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
  const offset = (new Date(state.year, state.month, 1).getDay() + 6) % 7;

  const cells = WEEKDAYS.map((d) => `<span class="cal-dow">${d}</span>`);
  for (let i = 0; i < offset; i++) cells.push(`<span class="cal-day empty"></span>`);

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = dayIso(state.year, state.month, d);
    const info = byDate.get(iso);
    const cls = [
      "cal-day",
      info ? "cal-day--busy" : "",
      info && info.meets ? "cal-day--meet" : "",
      info && !info.meets && !info.callbacks ? "cal-day--reminder" : "",
      iso < todayIso ? "cal-day--past" : "",
      iso === todayIso ? "cal-day--today" : "",
      iso === state.selected ? "cal-day--selected" : "",
    ]
      .filter(Boolean)
      .join(" ");
    // jedna kropka na pozycje, najpierw Meety; max 6, reszta jako "+N"
    let dots = "";
    const label = [];
    if (info) {
      const kinds = [...Array(info.meets).fill("meet"), ...Array(info.callbacks).fill(""), ...Array(info.reminders).fill("reminder")];
      const shown = kinds.length > 6 ? 5 : 6;
      dots = `<span class="cal-dots">${kinds.slice(0, shown).map((k) => `<i class="${k}"></i>`).join("")}${kinds.length > shown ? `<small>+${kinds.length - shown}</small>` : ""}</span>`;
      if (info.meets) label.push(`spotkania: ${info.meets}`);
      if (info.callbacks) label.push(`oddzwonienia: ${info.callbacks}`);
      if (info.reminders) label.push(`przypomnienia: ${info.reminders}`);
    }
    cells.push(
      `<button type="button" class="${cls}" data-day="${iso}"${label.length ? ` title="${label.join(", ")}"` : ""}><span class="cal-daynum">${d}</span>${dots}</button>`
    );
  }
  gridEl.innerHTML = cells.join("");
}

// najwazniejsze z miesiaca: ile czego, zalegle telefony, najblizsze spotkania
function renderMonthSummary() {
  const all = [...byDate.values()].flatMap((d) => d.items);
  const meets = all.filter((i) => i.kind === "meet");
  const callbacks = all.filter((i) => i.kind === "callback");
  const own = all.filter((i) => i.kind === "reminder");
  late = callbacks.filter((i) => i.date < todayIso && !i.closed);
  const next = meets.filter((i) => i.date >= todayIso).slice(0, 5);
  const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("pl-PL", { weekday: "short" });
  document.getElementById("cal-summary").innerHTML = `
    <h2>W tym miesiącu</h2>
    <div class="cal-summary-nums">
      <div><b>${meets.length}</b><span><i class="meet"></i>spotkania</span></div>
      <div><b>${callbacks.length}</b><span><i></i>oddzwonienia</span></div>
      ${own.length ? `<div><b>${own.length}</b><span><i class="reminder"></i>przypomnienia</span></div>` : ""}
    </div>
    ${late.length ? `<button type="button" class="cal-summary-late" data-go="${LATE}" aria-pressed="${state.selected === LATE}">Zaległe telefony: ${late.length}<span>Pokaż</span></button>` : ""}
    ${
      next.length
        ? `<h3>Najbliższe spotkania</h3>${next
            .map((i) => `<button type="button" data-go="${i.date}"><b>${shortDay(i.date)}<br>${Number(i.date.slice(8))}</b><strong>${escapeHtml(i.company)}</strong><small>${[i.time, i.caller].filter(Boolean).map(escapeHtml).join(" · ")}</small></button>`)
            .join("")}`
        : `<p>${meets.length ? "Wszystkie spotkania już były." : "Żadnych spotkań w tym miesiącu."}</p>`
    }`;
}
document.getElementById("cal-summary").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-go]");
  if (!btn) return;
  state.selected = btn.dataset.go;
  renderGrid();
  renderDetail(state.selected);
  // na telefonie szczegoly sa nad podsumowaniem, wiec trzeba do nich podjechac
  const { top } = detailEl.getBoundingClientRect();
  if (top < 0 || top > innerHeight - 160) detailEl.scrollIntoView({ behavior: "smooth", block: "start" });
});

function renderDetail(iso) {
  const all = iso === LATE;
  document.querySelector(".cal-summary-late")?.setAttribute("aria-pressed", String(all));
  const info = all ? { items: late } : byDate.get(iso);
  const head = `<div class="cal-detail-head">${all ? `Zaległe telefony: ${late.length}` : fmtDatePl(iso)}</div>`;
  const form = all || iso < todayIso ? "" : addForm();
  if (!info || !info.items.length) {
    detailEl.innerHTML = head + form + `<div class="empty-state">Nic zaplanowanego.</div>`;
    return;
  }
  const rows = info.items
    .map((it) =>
      it.kind === "reminder"
        ? reminderRow(it)
        : `
      <a class="cal-detail-row" href="/script.html?leadId=${it.lead_id}">
        <span class="cal-detail-kind ${it.kind}">${it.kind === "meet" ? "Meet" : "Oddzwoń"}</span>
        <span class="cal-detail-time">${escapeHtml(all ? shortDate(it.date) : it.time)}</span>
        <span class="cal-detail-company">${escapeHtml(it.company)}${it.note ? `<small>${escapeHtml(it.note)}</small>` : ""}</span>
        <span class="cal-detail-niche">${escapeHtml(it.niche_name)}${it.caller ? " · " + escapeHtml(it.caller) : ""}</span>
      </a>`
    )
    .join("");
  detailEl.innerHTML = head + form + rows;
}

// ---------- wlasne przypomnienia ----------
const reminderRow = (it) => `
  <div class="cal-detail-row cal-reminder${it.closed ? " is-done" : ""}">
    <span class="cal-detail-kind reminder">${it.closed ? "Zrobione" : "Pamiętaj"}</span>
    <span class="cal-detail-time">${escapeHtml(it.time)}</span>
    <span class="cal-detail-company">${it.lead_id ? `<a href="/script.html?leadId=${it.lead_id}">${escapeHtml(it.company)}</a>` : escapeHtml(it.company)}${it.note ? `<small>${escapeHtml(it.note)}</small>` : ""}</span>
    <span class="cal-detail-niche">${[it.niche_name, it.caller].filter(Boolean).map(escapeHtml).join(" · ")}</span>
    <span class="cal-reminder-actions">
      <button type="button" class="btn" data-reminder-done="${it.id}" data-value="${it.closed ? "" : "1"}">${it.closed ? "Przywróć" : "Zrobione"}</button>
      <button type="button" class="btn" data-reminder-delete="${it.id}">Usuń</button>
    </span>
  </div>`;

const addForm = () => `
  <form class="cal-add" id="cal-add">
    <input type="text" name="title" maxlength="200" required placeholder="Nowe przypomnienie, np. zadzwoń do drukarni" aria-label="O czym przypomnieć">
    <div>
      <label>Godzina <input type="time" name="time"></label>
      <label><input type="checkbox" name="both"> dla nas obu</label>
      <button type="submit" class="btn primary">Dodaj</button>
    </div>
  </form>`;

// zapis przypomnienia, potem swiezy kalendarz i dzwonek
async function changeReminder(btn, request, msg) {
  btn.disabled = true;
  try {
    const r = await request();
    await load();
    refreshNotifCount();
    calSyncToast(typeof msg === "function" ? msg(r) : msg);
  } catch (err) {
    btn.disabled = false;
    alert(err.message);
  }
}
detailEl.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const body = { title: f.title.value, when_at: state.selected + (f.time.value ? `T${f.time.value}` : ""), ...(f.both.checked ? { who: "" } : {}) };
  changeReminder(e.submitter || e.target.querySelector("button"), () => api.post("/api/reminders", body), (r) => (r.icloud.length ? "Zapisane, jest też w iCloud" : "Zapisane"));
});
detailEl.addEventListener("click", (e) => {
  const done = e.target.closest("[data-reminder-done]");
  if (done) {
    const on = Boolean(done.dataset.value);
    return changeReminder(done, () => api.patch(`/api/reminders/${done.dataset.reminderDone}`, { done: on }), on ? "Odhaczone" : "Przywrócone");
  }
  const del = e.target.closest("[data-reminder-delete]");
  if (del && confirm("Usunąć to przypomnienie?")) changeReminder(del, () => api.del(`/api/reminders/${del.dataset.reminderDelete}`), "Usunięte");
});
document.addEventListener("mmates:zmiana", () => {
  if (!detailEl.querySelector('#cal-add [name="title"]')?.value) load(); // nie kasujemy tego, co ktos wlasnie pisze
});

gridEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-day]");
  if (!btn) return;
  state.selected = btn.dataset.day;
  renderGrid();
  renderDetail(state.selected);
});

document.getElementById("cal-today").addEventListener("click", () => {
  state.year = now.getFullYear();
  state.month = now.getMonth();
  state.selected = todayIso;
  load();
});
document.getElementById("cal-mine").addEventListener("change", (e) => {
  state.mine = e.target.checked;
  load();
});

document.getElementById("cal-prev").addEventListener("click", () => {
  const d = new Date(state.year, state.month - 1, 1);
  state.year = d.getFullYear();
  state.month = d.getMonth();
  load();
});
document.getElementById("cal-next").addEventListener("click", () => {
  const d = new Date(state.year, state.month + 1, 1);
  state.year = d.getFullYear();
  state.month = d.getMonth();
  load();
});

load();
