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

const ICON = {
  clock: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5"/></svg>',
};
const KIND = { meet: "Google Meet", callback: "Oddzwoń", reminder: "Przypomnienie" };

function renderDetail(iso) {
  const all = iso === LATE;
  document.querySelector(".cal-summary-late")?.setAttribute("aria-pressed", String(all));
  const items = all ? late : byDate.get(iso)?.items || [];
  const [weekday, day] = all ? ["", ""] : fmtDatePl(iso).split(", ");
  const head = all
    ? `<div class="cal-detail-head"><h3>Zaległe telefony</h3><span>${late.length}</span></div>`
    : `<div class="cal-detail-head"><h3>${day}</h3><span>${iso === todayIso ? "dziś, " : ""}${weekday}</span></div>`;
  const list = items.length
    ? `<div class="cal-detail-list">${items.map((it) => detailRow(it, all)).join("")}</div>`
    : `<p class="cal-detail-empty">Nic zaplanowanego.</p>`;
  detailEl.innerHTML = head + (all || iso < todayIso ? "" : addForm()) + list;
}

// jeden uklad dla wszystkiego: znacznik, tresc, godzina. Przypomnienie ma zamiast kropki kolko do odhaczenia.
function detailRow(it, withDate) {
  const own = it.kind === "reminder";
  const who = own && it.caller === "dla obu" ? "dla nas obu" : it.caller;
  const meta = [it.niche_name, who].filter(Boolean).map((t) => ` · ${escapeHtml(t)}`).join("");
  const body = `
    <span class="cal-detail-text">
      <span class="cal-detail-company">${own && it.lead_id ? `<a href="/script.html?leadId=${it.lead_id}">${escapeHtml(it.company)}</a>` : escapeHtml(it.company)}</span>
      ${it.note ? `<span class="cal-detail-note">${escapeHtml(it.note)}</span>` : ""}
      <span class="cal-detail-meta"><b class="${it.kind}">${own && it.closed ? "Zrobione" : KIND[it.kind]}</b>${meta}</span>
    </span>
    <span class="cal-detail-time">${escapeHtml(withDate ? shortDate(it.date) : it.time)}</span>`;
  if (!own) return `<a class="cal-detail-row" href="/script.html?leadId=${it.lead_id}"><i class="cal-detail-dot ${it.kind}"></i>${body}</a>`;
  return `
    <div class="cal-detail-row cal-reminder${it.closed ? " is-done" : ""}">
      <button type="button" class="cal-check" data-reminder-done="${it.id}" data-value="${it.closed ? "" : "1"}" aria-pressed="${it.closed}" aria-label="Zrobione: ${escapeHtml(it.company)}" title="${it.closed ? "Przywróć" : "Zrobione"}">${ICON.check}</button>
      ${body}
      <button type="button" class="cal-trash" data-reminder-delete="${it.id}" aria-label="Usuń: ${escapeHtml(it.company)}" title="Usuń">${ICON.trash}</button>
    </div>`;
}

// ---------- wlasne przypomnienia ----------
// Godzina i "dla kogo" pokazuja sie dopiero, gdy ktos zaczyna pisac. Godzine mozna wpisac (9, 930, 9:30) albo kliknac.
const HOURS = Array.from({ length: 15 }, (_, i) => pad(i + 7)); // 07-21, inne da sie wpisac
const addForm = () => `
  <form class="cal-add" id="cal-add" autocomplete="off">
    <input type="text" name="title" maxlength="200" required placeholder="Nowe przypomnienie" aria-label="O czym przypomnieć">
    <div class="cal-add-more">
      <div class="cal-seg" role="radiogroup" aria-label="Dla kogo">
        <label><input type="radio" name="who" value="me" checked><span>Dla mnie</span></label>
        <label><input type="radio" name="who" value="both"><span>Dla nas obu</span></label>
      </div>
      <div class="cal-add-row">
        <label class="cal-time">${ICON.clock}<input type="text" name="time" inputmode="numeric" maxlength="5" placeholder="Cały dzień" aria-label="Godzina, puste to cały dzień"></label>
        <button type="submit" class="btn primary">Dodaj</button>
      </div>
      <div class="cal-hours" hidden>
        <div>${HOURS.map((h) => `<button type="button" class="term-hour" data-h="${h}">${Number(h)}</button>`).join("")}</div>
        <div class="cal-minutes">${["00", "15", "30", "45"].map((m) => `<button type="button" class="term-hour" data-m="${m}">:${m}</button>`).join("")}</div>
        <button type="button" class="cal-allday" data-allday>Cały dzień, bez godziny</button>
      </div>
    </div>
  </form>`;

// "9" -> "09:00", "930" -> "09:30", "" -> "", bzdura -> null
function parseTime(text) {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})(?:[:., ]?(\d{2}))?$/.exec(t);
  return m && Number(m[1]) < 24 && Number(m[2] || 0) < 60 ? `${pad(Number(m[1]))}:${m[2] || "00"}` : null;
}
function showTime(form, value) {
  const field = form.elements.time;
  if (value !== undefined) field.value = value;
  const time = parseTime(field.value);
  field.setCustomValidity(time === null ? "Wpisz godzinę, np. 9:30" : "");
  const [h, m] = (time || "").split(":");
  form.querySelectorAll("[data-h]").forEach((b) => b.classList.toggle("selected", b.dataset.h === h));
  form.querySelectorAll("[data-m]").forEach((b) => b.classList.toggle("selected", b.dataset.m === m));
}
detailEl.addEventListener("focusin", (e) => {
  const form = e.target.closest("#cal-add");
  if (!form) return;
  form.classList.add("is-open");
  if (e.target.name === "time") form.querySelector(".cal-hours").hidden = false;
  else if (e.target.name === "title") form.querySelector(".cal-hours").hidden = true;
});
detailEl.addEventListener("input", (e) => e.target.name === "time" && showTime(e.target.form));
detailEl.addEventListener("change", (e) => e.target.name === "time" && showTime(e.target.form, parseTime(e.target.value) ?? e.target.value));
document.addEventListener("pointerdown", (e) => {
  const form = document.getElementById("cal-add");
  if (!form || form.contains(e.target)) return;
  form.querySelector(".cal-hours").hidden = true;
  if (!form.elements.title.value) form.classList.remove("is-open");
});
detailEl.addEventListener("keydown", (e) => {
  const hours = e.key === "Escape" && detailEl.querySelector(".cal-hours");
  if (hours) hours.hidden = true;
});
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
  const time = parseTime(f.time.value);
  const body = { title: f.title.value, when_at: state.selected + (time ? `T${time}` : ""), ...(f.who.value === "both" ? { who: "" } : {}) };
  changeReminder(e.submitter || e.target.querySelector("button"), () => api.post("/api/reminders", body), (r) => (r.icloud.length ? "Zapisane, jest też w iCloud" : "Zapisane"));
});
detailEl.addEventListener("click", (e) => {
  const pick = e.target.closest("[data-h], [data-m], [data-allday]");
  if (pick) {
    const form = pick.form;
    const [h, m] = (parseTime(form.elements.time.value) || ":").split(":");
    if ("allday" in pick.dataset) showTime(form, "");
    else showTime(form, `${pick.dataset.h || h || "09"}:${pick.dataset.m || m || "00"}`);
    if (!pick.dataset.h) form.querySelector(".cal-hours").hidden = true; // minuty albo caly dzien = wybrane
    return;
  }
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
