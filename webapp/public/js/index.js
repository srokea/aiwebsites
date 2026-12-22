// Start (index.html) i Cold Call (coldcall.html) - wspolny plik, bo dziela statystyki, wyszukiwarke
// i okienko osoby. Kazdy kawalek rysuje sie tylko tam, gdzie jest jego kontener.

let meta = null;
let usersByName = {}; // display_name -> user (patrz "Kto dzwonił" ikonki w panelu "Najblizsze")
const byId = (id) => document.getElementById(id);

// ---------- panel Kasy na Starcie ----------
// Realne liczby z historii transakcji, zawsze ze wszystkich aplikacji razem. Caly panel to jeden <a> -> klik gdziekolwiek prowadzi na /kasa.html.

const money = (n) => `${Math.round(n).toLocaleString("pl-PL")} zł`;
const plCount = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

function financePipelineHtml(f) {
  if (!f.pipelineCount) return "";
  const word = f.pipelineCount === 1 ? "Meet" : f.pipelineCount < 5 ? "Meety" : "Meetów";
  const bonus = f.pipelineCount * (f.monthlyRate || 100);
  return `<div class="finance-potential">🚀 W grze: <b>${f.pipelineCount}</b> ${word} — domknij wszystkie i abonament rośnie o <b>+${money(bonus)}</b>/mies.</div>`;
}

function renderFinancePanel(f) {
  const panel = byId("finance-panel");
  if (!panel || !f) return;
  const waiting = f.settle.all;
  const alert = waiting ? `<span class="finance-alert">${waiting} do rozliczenia</span>` : "";
  const item = (num, lbl) => `<div class="finance-item"><div class="finance-num">${num}</div><div class="finance-lbl">${lbl}</div></div>`;

  panel.innerHTML = `
    <div class="finance-head">
      <span class="finance-title">💰 Kasa</span>
      ${alert}
      <span class="finance-more" aria-hidden="true">›</span>
    </div>
    <div class="finance-row">
      ${item(f.clients, plCount(f.clients, "Klient", "Klientów", "Klientów"))}
      ${item(money(f.income), "Przychód")}
      ${item(money(f.expense), "Koszty")}
      ${item(money(f.balance), "Zarobione na czysto")}
    </div>
    ${f.pipelineCount ? `<div class="finance-foot">${financePipelineHtml(f)}</div>` : ""}
  `;
}

let lastStats = null;
let lastNfc = null;

// ---------- panel: najblizsze spotkania i callbacki ----------

function dayLabel(diffDays) {
  if (diffDays === -1) return "wczoraj";
  if (diffDays < 0) return `${Math.abs(diffDays)} dni temu`;
  if (diffDays === 0) return "dziś";
  if (diffDays === 1) return "jutro";
  return `za ${diffDays} dni`;
}

// #14 - kolko postepu budowy strony przy pozycji w "Najblizsze Google Meety". Klik przestawia
// na kolejny etap (i zawija sie z powrotem na "Wcale"), zeby dalo sie to ustawic bez wchodzenia
// w nisze - etapy i kolory pochodza z SITE_PROGRESS_OPTIONS w server/constants.js.
function siteProgressHtml(item) {
  const stages = (meta && meta.siteProgressOptions) || [];
  if (!stages.length) return "";
  const stage = stages.find((s) => s.value === (item.site_progress || 0)) || stages[0];
  const circumference = 2 * Math.PI * 7;
  return `
    <button type="button" class="site-progress" data-progress-lead="${item.id}" data-progress-stage="${stage.value}"
            title="Strona: ${escapeHtml(stage.label)} — kliknij, żeby zmienić">
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
        <circle cx="10" cy="10" r="7" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="3"></circle>
        <circle cx="10" cy="10" r="7" fill="none" stroke="${stage.color}" stroke-width="3" stroke-linecap="round"
                transform="rotate(-90 10 10)"
                stroke-dasharray="${circumference}" stroke-dashoffset="${circumference * (1 - stage.pct / 100)}"></circle>
      </svg>
    </button>
  `;
}

// #10 - guzik kopiujacy gotowego SMS-a z podstawiona godzina jutrzejszego spotkania
function smsCopyHtml(item, d) {
  const hour = d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
  return `<button type="button" class="sms-copy-btn" data-sms-hour="${escapeHtml(hour)}" title="Skopiuj SMS potwierdzający">✉️</button>`;
}

function upcomingItemHtml(item, withTime) {
  const d = new Date(item.when_at);
  if (isNaN(d.getTime())) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayOnly = new Date(d);
  dayOnly.setHours(0, 0, 0, 0);
  const diffDays = Math.round((dayOnly - today) / 86400000);

  const dateLabel = withTime
    ? `${d.toLocaleDateString("pl-PL", { day: "numeric", month: "short" })} · ${d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleDateString("pl-PL", { day: "numeric", month: "long" });

  // Na liscie Closing data to ostatnia zmiana leada, a nie umowiony termin - wiec zamiast
  // "16 dni temu" (co sugerowaloby przegapiony termin) mowimy wprost, ile lezy bez ruchu.
  const badgeText =
    item._list === "closing" ? (diffDays === 0 ? "dziś ruszone" : `${Math.abs(diffDays)} dni bez ruchu`) : dayLabel(diffDays);

  // pinezka tylko gdy lead ma notatki - klik pokazuje je w dymku (patrz openNotePopover)
  const notes = item.notes || [];
  const pin = notes.length
    ? `<button type="button" class="note-pin-btn" data-item-key="${escapeHtml(itemKey(item))}" title="Pokaż notatkę">📌</button>`
    : "";
  // ikonka osoby "Kto dzwonił" - zawsze pierwsza w rzedzie, wiec ląduje na lewo od pinezki
  // (jesli sa notatki) albo wprost na lewo od "za X dni" (jesli nie ma)
  // obramowka wokol avatara w kolorze TEJ osoby (Sylwester niebieski, Nikodem pomaranczowy) -
  // zeby jednym rzutem oka bylo widac, czyj to termin, bez czytania tooltipa
  const caller = usersByName[item.caller];
  const ring = caller ? caller.color || (meta && meta.callerColors[item.caller]) || "#888" : "#888";
  const callerIcon = caller
    ? `<span class="upcoming-caller-icon" style="--ring-color:${ring}" title="${escapeHtml(item.caller)}">${avatarGlyphHtml(caller, 18)}</span>`
    : "";

  // dodatki zalezne od listy: postep strony przy Meetach, guzik SMS przy jutrzejszych
  const extra = item._list === "meet" ? siteProgressHtml(item) : item._list === "sms" ? smsCopyHtml(item, d) : "";

  // im blizej terminu (za 2 dni / jutro / dzis), tym mocniej caly wiersz podswietla sie na
  // zolto (patrz .upcoming-item.r-* w style.css) - przeterminowane i dalsze niz za 2 dni
  // zostaja bez zmian, tak samo jak sama klasa na badge'u ponizej
  const urgency = urgencyClass(diffDays);

  // &lead=<id> - widok niszy przescrolluje do tego wiersza i chwilowo go podswietli
  return `
    <a class="upcoming-item ${urgency}" href="/niche.html?slug=${encodeURIComponent(item.niche_slug)}&lead=${item.id}">
      <div class="upcoming-who">
        <span class="upcoming-name">${escapeHtml(item.company_name)}</span>
        <span class="upcoming-niche">${escapeHtml(item.niche_name)}${item.city ? " · " + escapeHtml(shortCity(item.city)) : ""}</span>
      </div>
      <div class="upcoming-when">
        <span class="upcoming-date">${dateLabel}</span>
        <span class="upcoming-badge-row">${extra}${callerIcon}${pin}<span class="reminder-badge ${urgency}">${badgeText}</span></span>
      </div>
    </a>
  `;
}

// ---------- pinezka: dymek z notatkami leada ----------

// ten sam lead moze byc na obu listach (meet + callback), wiec klucz zawiera typ listy
const itemKey = (item) => `${item._list}-${item.id}`;
let upcomingNotes = new Map();
let notePopoverEl = null;

function closeNotePopover() {
  if (notePopoverEl) notePopoverEl.remove();
  notePopoverEl = null;
}

function openNotePopover(btn, notes) {
  closeNotePopover();
  const pop = document.createElement("div");
  pop.className = "note-pop";
  pop.innerHTML = notes
    .map(
      (n) => `
      <div class="note-pop-item">
        <div class="note-pop-content">${escapeHtml(n.content)}</div>
        <div class="note-pop-date">${noteDateLabel(n.created_at)}</div>
      </div>`
    )
    .join("");
  document.body.appendChild(pop);

  // dymek pod pinezka, dosuniety tak, zeby nie wyszedl poza viewport
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + 8}px`;
  notePopoverEl = pop;
}

// #4 - przelacznik "Moje" nad panelem "Najblizsze": zawezenie wszystkich 4 list do leadow
// przypisanych zalogowanemu (patrz "caller" na leadzie). Serwer filtruje sam (nie tylko widoczne
// pozycje, ale i licznik "(N)" w naglowku), wiec przy wlaczonym przelaczniku dociagamy dane od nowa
// zamiast przycinac juz wczytana (nieprzefiltrowana) liste po stronie przegladarki.
let showOnlyMine = true; // przy kazdym wejsciu wlaczone

// firma z mapy NFC: "wroc" (nie bylo wlasciciela) albo "zrob karte" (zgodzili sie, a karty nie ma)
function nfcItemHtml(p, list) {
  const href =
    list === "card"
      ? `/reviews.html?nazwa=${encodeURIComponent(p.name)}&pin=${encodeURIComponent(p.ref)}`
      : `/mapa.html?punkt=${encodeURIComponent(p.ref)}`;
  const seen = p.last_visited_at ? new Date(p.last_visited_at.length > 10 ? p.last_visited_at : `${p.last_visited_at}T00:00:00`) : null;
  return `
    <a class="upcoming-item" href="${href}">
      <div class="upcoming-who">
        <span class="upcoming-name">${escapeHtml(p.name || "bez nazwy")}</span>
        <span class="upcoming-niche">${escapeHtml(p.place || "")}</span>
      </div>
      <div class="upcoming-when">
        ${seen && !isNaN(seen) ? `<span class="upcoming-date">${seen.toLocaleDateString("pl-PL", { day: "numeric", month: "long" })}</span>` : ""}
        ${p.caller && usersByName[p.caller] ? `<span class="upcoming-badge-row"><span class="upcoming-caller-icon" style="--ring-color:${usersByName[p.caller].color || "#888"}" title="${escapeHtml(p.caller)}">${avatarGlyphHtml(usersByName[p.caller], 18)}</span></span>` : ""}
      </div>
    </a>`;
}

// ---------- przypomnienia, ktore nie sa terminami ----------
const daysAgo = (n) => (n === 0 ? "dzisiaj" : n === 1 ? "wczoraj" : `${n} dni temu`);
const plainItem = (href, name, sub, right) => `
    <a class="upcoming-item" href="${href}">
      <div class="upcoming-who"><span class="upcoming-name">${escapeHtml(name)}</span><span class="upcoming-niche">${escapeHtml(sub)}</span></div>
      ${right ? `<div class="upcoming-when"><span class="upcoming-date">${escapeHtml(right)}</span></div>` : ""}
    </a>`;

// Cold Call: ile telefonow zostalo do dziennego celu, w rogu ekranu (w weekend nie ma planu)
function renderGoal(view) {
  const el = byId("goal-float");
  el.hidden = view === "nfc" || !lastStats || isRestDay() || !lastStats.todo;
  if (el.hidden) return;
  const { calledToday: done, dailyGoal: goal } = lastStats;
  const left = goal - done;
  el.innerHTML = `
    <span class="goal-ring" style="--share:${Math.min(1, done / goal) * 360}deg"><b>${done}</b></span>
    <span class="goal-text">${left > 0 ? `<strong>${left} ${plCount(left, "telefon", "telefony", "telefonów")}</strong><span>na dziś</span>` : "<strong>Cel zrobiony</strong><span>na dziś</span>"}</span>`;
}

// Panel powitania: po lewej najblizszy termin, po prawej ile jest na dzis (z wlaczonym "Tylko moje" - Twoje)
function renderDay({ meets, callbacks, sms }) {
  const today = isoDay(new Date());
  const day = (i) => i.when_at.slice(0, 10);
  const now = Date.now();
  const meet = meets.find((i) => new Date(i.when_at) >= now);
  const next = meet || callbacks.find((i) => day(i) >= today);
  const box = byId("day-next");
  if (next) {
    const inDays = Math.round((Date.parse(day(next)) - Date.parse(today)) / 86400000);
    const when = meet ? `${dayLabel(inDays)}, ${clockTime(new Date(next.when_at))}` : dayLabel(inDays);
    box.href = `/niche.html?slug=${encodeURIComponent(next.niche_slug)}&lead=${next.id}`;
    box.innerHTML = `<span>${meet ? "Najbliższy Meet" : "Najbliższy telefon"}</span><strong>${escapeHtml(next.company_name)}</strong><span>${when}</span>`;
  } else {
    box.href = "/coldcall.html";
    box.innerHTML = "<span>Najbliższy termin</span><strong>Nic nie umówione</strong><span>Dobra pora, żeby podzwonić</span>";
  }
  const count = (n, ...forms) => (n ? `${n} ${plCount(n, ...forms)}` : "");
  const todo = [
    count(meets.filter((i) => day(i) === today).length, "Meet", "Meety", "Meetów"),
    count(callbacks.filter((i) => day(i) === today).length, "telefon", "telefony", "telefonów"),
    count(sms.length, "SMS", "SMS-y", "SMS-ów"),
  ].filter(Boolean);
  const late = callbacks.filter((i) => day(i) < today).length;
  byId("day-today").innerHTML = `<span>Na dziś</span><strong>${todo.join(", ") || "Nic nie goni"}</strong><span>${late ? `${count(late, "zaległy telefon", "zaległe telefony", "zaległych telefonów")}` : "Bez zaległości"}</span>`;
}

// Karty NFC: gdzie teraz isc i do kogo zajrzec, bo jego karty nikt nie uzywa
const walkRows = (n) => n.streets.map((s) => plainItem(`/mapa.html?ulica=${encodeURIComponent(s.street)}`, s.street, `${s.count} ${plCount(s.count, "firma", "firmy", "firm")} do odwiedzenia`, ""));
const walkNote = (n) => (n.lastWalk ? `Ostatnio w terenie: ${daysAgo(Math.round((Date.parse(isoDay(new Date())) - Date.parse(n.lastWalk)) / 86400000))}` : "Jeszcze nikt nie był w terenie");
const idleRows = (n) => n.idle.map((c) => plainItem("/reviews.html", c.name, c.never ? "nikt jeszcze nie zeskanował" : "zajrzyj do właściciela", c.never ? `od ${c.days} dni` : `skan ${daysAgo(c.days)}`));

async function loadUpcoming() {
  const view = currentApp();
  const url =
    showOnlyMine && currentUser
      ? `/api/upcoming?caller=${encodeURIComponent(currentUser.display_name)}`
      : "/api/upcoming";
  const { meets, meetsTotal, callbacks, callbacksTotal, sms, smsTotal, closing, closingTotal } = await api.get(url);
  const panel = byId("upcoming-panel");
  renderGoal(view);
  renderDay({ meets, callbacks, sms });

  meets.forEach((i) => (i._list = "meet"));
  callbacks.forEach((i) => (i._list = "cb"));
  sms.forEach((i) => (i._list = "sms"));
  closing.forEach((i) => (i._list = "closing"));
  upcomingNotes = new Map([...meets, ...callbacks, ...sms, ...closing].map((i) => [itemKey(i), i.notes || []]));

  // Kazda lista to osobny widzet i przewija sie w srodku. Pusta lista nie zajmuje miejsca - trafia
  // do jednej linijki pod spodem. total = wszystkie pozycje.
  let quiet = [];
  const widget = (key, title, rows, total, note = "") => {
    if (!rows.length) {
      quiet.push(title);
      return "";
    }
    return `
    <section class="widget" data-widget="${key}">
      <div class="widget-head"><span class="widget-icon widget-icon--${key}">${navSvg(WIDGET_ICONS[key])}</span><span>${title}${note ? `<small>${note}</small>` : ""}</span>${total === null ? "" : `<span class="upcoming-count">${total}</span>`}</div>
      <div class="widget-list${rows.length > WIDGET_FITS ? " is-long" : ""}">${rows.join("")}</div>
    </section>`;
  };
  const calls = (key, title, items, total, withTime) => widget(key, title, items.map((i) => upcomingItemHtml(i, withTime)).filter(Boolean), total);
  const mine = (p) => !showOnlyMine || !currentUser || p.caller === currentUser.display_name;
  const places = (key, title, items) => {
    const rows = items.filter(mine);
    return widget(key, title, rows.map((p) => nfcItemHtml(p, key)), rows.length);
  };

  // osobna czesc na kazda aplikacje; naglowek tylko w "Wszystko", bo przy jednej mowi to przelacznik
  const section = (app, widgets) => {
    quiet = [];
    const html = widgets();
    const { label, icon } = APP_VIEWS.find((a) => a.value === app);
    return `
    <section class="upcoming-app" data-app-part="${app}">
      ${view === "all" ? `<h2 class="upcoming-app-head">${navSvg(icon)}${label}</h2>` : ""}
      ${html ? `<div class="upcoming-panel">${html}</div>` : ""}
      ${quiet.length ? `<p class="widgets-quiet">${html ? "Tu nic nie czeka" : "Nic nie czeka"}: ${quiet.join(", ")}.</p>` : ""}
    </section>`;
  };
  panel.innerHTML =
    (view === "nfc"
      ? ""
      : section("coldcall", () =>
          calls("meet", "Spotkania na Meet", meets, meetsTotal, true) +
          calls("call", "Do oddzwonienia", callbacks, callbacksTotal, false) +
          calls("sms", "SMS-y do wysłania", sms, smsTotal, true) +
          calls("closing", "Do domknięcia", closing, closingTotal, false))) +
    (view === "coldcall" || !lastNfc
      ? ""
      : section("nfc", () =>
          places("card", "Karty do zrobienia", lastNfc.toProgram) +
          places("back", "Wróć do nich", lastNfc.comeback) +
          widget("idle", "Karty bez ruchu", idleRows(lastNfc), lastNfc.idle.length, "Zajrzyj, czy karta stoi na ladzie") +
          widget("walk", "Pora na obchód", walkRows(lastNfc), null, walkNote(lastNfc))));
}

const WIDGET_FITS = 4; // wiecej wierszy = lista przewija sie w srodku
const WIDGET_ICONS = {
  meet: '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>',
  call: APP_VIEWS[0].icon,
  sms: '<path d="M21 12a8 8 0 0 1-8 8H4l1.8-3.2A8 8 0 1 1 21 12z"/>',
  closing: '<path d="M5 21V4M5 4h13l-3 4.5L18 13H5"/>',
  card: APP_VIEWS[1].icon,
  idle: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  walk: '<path d="M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7z"/><path d="M9 4v13M15 7v13"/>',
  back: '<path d="M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.3"/>',
};
// panel powitania nad Kasa: pora dnia, zegar i data
function greeting(h) {
  if (h >= 5 && h < 12) return "☀️ Dzień dobry";
  if (h >= 12 && h < 18) return "🌤️ Miłego popołudnia";
  if (h >= 18 && h < 23) return "🌆 Dobry wieczór";
  return "🌙 Nocna zmiana?";
}
if (byId("greeting-panel")) {
  everyMinute((d) => {
    byId("greeting-main").innerHTML = `
      <div class="greeting-text">${greeting(d.getHours())}, <span>MMates</span></div>
      <div class="greeting-clock">${clockTime(d)}</div>
      <div class="greeting-date">${d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" })}</div>`;
  });
}

byId("upcoming-mine-toggle")?.addEventListener("change", async (e) => {
  // bez zalogowanego usera (jeszcze nie doladowany) nie ma czego filtrowac - w praktyce
  // zmiana zawsze przychodzi dlugo po starcie strony, wiec currentUser juz jest gotowy
  if (!currentUser) {
    e.target.checked = false;
    return;
  }
  showOnlyMine = e.target.checked;
  await loadUpcoming();
});

// Odmalowuje sam guzik po zmianie etapu (bez przeladowania calej listy) - patrz uzasadnienie
// przy wywolaniu ponizej.
function applySiteProgressStage(btn, stage) {
  const circumference = 2 * Math.PI * 7;
  btn.dataset.progressStage = stage.value;
  btn.title = `Strona: ${stage.label} — kliknij, żeby zmienić`;
  const ring = btn.querySelector("svg circle:last-child");
  ring.setAttribute("stroke", stage.color);
  ring.setAttribute("stroke-dashoffset", circumference * (1 - stage.pct / 100));
}

// #14 - klik w kolko przestawia etap budowy strony na kolejny (po ostatnim wraca na "Wcale").
// Odswiezamy TYLKO ten guzik (nie cale loadUpcoming()) - kazda z 4 list ma wlasny wewnetrzny
// scroll (.upcoming-list, max-height + overflow-y), a panel.innerHTML = ... w loadUpcoming()
// buduje te listy od zera, wiec kazdy taki reload zerowal scrollTop i "wyrzucal" na gore listy
// kogokolwiek, kto byl przescrollowany nizej - dokladnie ten bug, ktory to omija.
byId("upcoming-panel")?.addEventListener("click", async (e) => {
  const btn = e.target.closest(".site-progress");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();

  const stages = meta.siteProgressOptions || [];
  const current = Number(btn.dataset.progressStage);
  const idx = stages.findIndex((s) => s.value === current);
  const next = stages[(idx + 1) % stages.length];
  try {
    await api.patch(`/api/leads/${btn.dataset.progressLead}`, { site_progress: next.value });
    applySiteProgressStage(btn, next);
  } catch (err) {
    alert("Nie udalo sie zapisac postepu strony: " + err.message);
  }
});

// #10 - guzik kopiuje gotowa tresc SMS-a z podstawiona godzina jutrzejszego spotkania
byId("upcoming-panel")?.addEventListener("click", async (e) => {
  const btn = e.target.closest(".sms-copy-btn");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();

  const text = (meta.smsConfirmTemplate || "").replace("{godzina}", btn.dataset.smsHour);
  const ok = await copyText(text);
  btn.textContent = ok ? "✅" : "✖";
  btn.classList.toggle("copied", ok);
  setTimeout(() => {
    btn.textContent = "✉️";
    btn.classList.remove("copied");
  }, 1600);
});

// pinezka siedzi w <a> - preventDefault, zeby klik nie nawigowal do niszy
byId("upcoming-panel")?.addEventListener("click", (e) => {
  const btn = e.target.closest(".note-pin-btn");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const wasOpen = notePopoverEl && notePopoverEl.dataset.forKey === btn.dataset.itemKey;
  closeNotePopover();
  if (wasOpen) return; // drugi klik w te sama pinezke = tylko zamknij
  openNotePopover(btn, upcomingNotes.get(btn.dataset.itemKey) || []);
  notePopoverEl.dataset.forKey = btn.dataset.itemKey;
});

document.addEventListener("click", (e) => {
  if (notePopoverEl && !notePopoverEl.contains(e.target) && !e.target.closest(".note-pin-btn")) closeNotePopover();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeNotePopover();
});
window.addEventListener("scroll", closeNotePopover, { passive: true });

// ---------- #9: animacja wykresow przy wejsciu i po odswiezeniu ----------
// Wykresy rysuja sie "od zera" za kazdym razem, gdy dane sa swiezo wczytane (wejscie na strone,
// F5, powrot z podstrony) - nie przy kazdym pollingu obecnosci, zeby nie migalo co 6 sekund.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// procent w srodku donuta dobija do wartosci razem z rysowaniem pierscienia
function countUpPct(el, to, duration = 900) {
  if (!el) return;
  if (reducedMotion()) {
    el.textContent = `${to}%`;
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    el.textContent = `${Math.round(to * (1 - Math.pow(1 - t, 3)))}%`;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Paski renderuja sie z width:0 i docelowa szerokoscia w data-w - tu tylko ja przypisujemy,
// a rozjezdzanie sie robi transition z CSS. Podwojne rAF, bo po jednym przegladarka potrafi
// zlaczyc "0%" i "60%" w jedno wyliczenie stylu i animacja by nie ruszyla.
function growBars(selector, stagger = 90) {
  const bars = [...document.querySelectorAll(selector)];
  if (!bars.length) return;
  if (reducedMotion()) {
    bars.forEach((b) => (b.style.width = `${b.dataset.w}%`));
    return;
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      bars.forEach((b, i) => {
        b.style.transitionDelay = `${i * stagger}ms`;
        b.style.width = `${b.dataset.w}%`;
      });
    })
  );
}

async function loadStats() {
  const stats = await api.get("/api/stats");
  lastStats = stats;
  renderFinancePanel(stats.finance);
  if (!byId("global-stats")) return;

  // "Wszystkich leadów" pokazuje eligible (bez wlasnej strony/jakosci 0), nie surowy total z bazy -
  // inaczej "Wszystkich" nie sumowaloby sie do "Zadzwonionych" + "Do zrobienia" (te dwa juz
  // pomijaja leady spoza eligible, patrz STATS_ELIGIBLE_SQL w server/leadStatus.js)
  document.getElementById("global-stats").innerHTML = `
    <div class="stat-card"><div class="num">${stats.eligible}</div><div class="label">${statIcon("layers")}Wszystkich leadów</div></div>
    <div class="stat-card"><div class="num">${stats.called}</div><div class="label">${statIcon("check")}Zadzwonionych</div></div>
    <div class="stat-card"><div class="num">${stats.todo}</div><div class="label">${statIcon("list")}Do zrobienia</div></div>
    <div class="stat-card"><div class="num">${stats.calledToday}/${stats.dailyGoal}</div><div class="label">${statIcon("flame")}Dzisiaj${isRestDay() ? " (wolne)" : ""}</div></div>
  `;

  const donutRow = document.getElementById("donut-row");
  const total = stats.interestedBreakdown.reduce((s, o) => s + o.count, 0);
  if (!total) {
    donutRow.innerHTML = `<div class="empty-state">Brak danych do statystyk zbiorczych — dodaj pierwszą niszę.</div>`;
    return;
  }

  // Wykres i legenda z kropkami na stronie glownej pokazuja tylko kluczowe statusy
  // (meta.donutOrder) - reszta (np. Strona, SMS, Brak wlasciciela) nie jest tu w ogole
  // wyswietlana (nadal liczy sie do "zadzwonionych"/postepu, tylko nie zaśmieca tej listy)
  const donutData = (meta.donutOrder || [])
    .map((v) => stats.interestedBreakdown.find((o) => o.value === v))
    .filter(Boolean);
  const donutTotal = donutData.reduce((s, o) => s + o.count, 0) || 1;

  let acc = 0;
  const stops = donutData
    .filter((o) => o.count > 0)
    .map((o) => {
      const start = (acc / donutTotal) * 360;
      acc += o.count;
      return `${o.color} ${start}deg ${(acc / donutTotal) * 360}deg`;
    })
    .join(", ");

  // #5 - klik w status = tabela leadow z tym statusem ze wszystkich nisz (niche.html?status=)
  const legendItem = (color, label, value, status) => `
    <a class="legend-item clickable" href="/niche.html?status=${encodeURIComponent(status)}" title="Pokaż: ${escapeHtml(label)} — wszystkie nisze">
      <span class="legend-dot" style="background:${color}"></span>
      <span class="lbl">${escapeHtml(label)}</span>
      <span class="val">${value}</span>
    </a>
  `;

  const legend = donutData.map((o) => legendItem(o.color, o.label, o.count, o.value)).join("");

  const maxCaller = Math.max(1, ...stats.byCaller.map((c) => c.count));
  const topCount = Math.max(0, ...stats.byCaller.map((c) => c.count));
  const callerBars = stats.byCaller
    .map((c) => {
      const color = meta.callerColors[c.caller] || "var(--blue)";
      const w = Math.round((c.count / maxCaller) * 100);
      const crown = topCount > 0 && c.count === topCount ? `<span class="crown" title="Lider">👑</span>` : "";
      return `
        <div class="caller-bar-row clickable" data-caller="${escapeHtml(c.caller)}" title="Statystyki: ${escapeHtml(c.caller)}">
          <span style="color:${color}; font-weight:600;">${crown}${escapeHtml(c.caller)}</span>
          <div class="caller-bar-track"><div class="caller-bar-fill" style="width:0; background:${color};" data-w="${w}"></div></div>
          <span>${c.count}</span>
        </div>
      `;
    })
    .join("");

  // postep liczony wzgledem leadow bez wlasnej strony (eligible), nie wszystkich w bazie
  const calledPct = stats.eligible ? Math.round((stats.called / stats.eligible) * 100) : 0;
  const pctColor = calledPct < 50 ? "#e06050" : calledPct < 70 ? "#c0a050" : calledPct < 90 ? "#5cb85c" : "#2e7d4e";

  // pierscien to osobna warstwa pod srodkiem donuta - dzieki temu maska animujaca rysowanie
  // wykresu nie zjada tez procentu w srodku (maska dziala na cale poddrzewo elementu)
  donutRow.innerHTML = `
    <div class="donut">
      <div class="donut-ring" style="background: conic-gradient(${stops})"></div>
      <div class="donut-pct">
        <span class="pct-num" style="color:${pctColor}">0%</span>
        <span class="pct-lbl">zrobione</span>
      </div>
    </div>
    <div class="legend">
      <div class="section-title" style="margin-bottom:2px">Status zainteresowania</div>
      ${legend}
    </div>
    <div class="caller-bars" style="flex:1; min-width:200px;">
      <div class="section-title" style="margin-bottom:2px">Zadzwonione wg osoby</div>
      ${callerBars || '<div class="legend-item"><span class="lbl">Jeszcze żadnych połączeń</span></div>'}
    </div>
  `;

  countUpPct(donutRow.querySelector(".pct-num"), calledPct);
  growBars(".caller-bar-fill");
}

// ---------- kto teraz jest w ktorej niszy (dashboard) ----------
// Zbiorczy odpowiednik "kto tu jest" z niche.js - tu nie interesuje nas KTORY lead,
// tylko sama obecnosc w niszy (rowniez lead_id=0, patrz server/routes/presence.js),
// wiec ikonki lezą przy calej niszy, nie przy pojedynczym wierszu leada.
let lastNiches = [];
let presenceByNiche = new Map(); // niche_id -> [{ display_name, avatar, avatar_kind, color }, ...]

let nicheBarsAnimated = false;

function nicheCardHtml(n) {
  const pct = n.eligible ? Math.round((n.called / n.eligible) * 100) : 0;
  const present = presenceByNiche.get(n.id) || [];
  const icons = present.length
    ? `<span class="niche-presence-icons">${present.map((u) => avatarGlyphHtml(u, 22)).join("")}</span>`
    : "";
  const todo = n.eligible - n.called;
  const fact = (num, lbl, cls = "") => `<span class="${num ? cls : "is-zero"}"><b>${num}</b> ${lbl}</span>`;
  return `
    <a class="niche-card" style="--niche:${n.color || "#8088a0"}" href="/niche.html?slug=${encodeURIComponent(n.slug)}">
      <span class="niche-card-head"><span class="niche-card-name">${escapeHtml(n.name)}</span>${icons}</span>
      <span class="niche-card-todo"><b>${todo}</b> do zadzwonienia</span>
      <span class="niche-card-bar"><span class="progress-track"><span class="progress-fill" style="width:${nicheBarsAnimated ? pct : 0}%" data-w="${pct}"></span></span><span>${n.called}/${n.eligible}</span></span>
      <span class="niche-card-facts">
        ${fact(n.meets, plCount(n.meets, "Meet", "Meety", "Meetów"))}
        ${fact(n.waiting, "czeka na telefon")}
        ${fact(n.won, "dopięte", "is-won")}
      </span>
    </a>
  `;
}

function renderNicheRows() {
  // postep liczony wzgledem "eligible", czyli leadow bez wlasnej strony (STATS_ELIGIBLE_SQL)
  byId("niche-grid").innerHTML =
    lastNiches.map(nicheCardHtml).join("") +
    `<button type="button" class="niche-card niche-card--add" id="add-tile"><span aria-hidden="true">+</span>Dodaj niszę</button>`;
  byId("add-tile").addEventListener("click", openModal);

  if (!nicheBarsAnimated) {
    nicheBarsAnimated = true;
    growBars(".niche-card .progress-fill", 50);
  }
}

async function loadNiches() {
  lastNiches = await api.get("/api/niches");
  nicheBarsAnimated = false; // swieze dane = paski rysuja sie od nowa (patrz growBars)
  renderNicheRows();
}

async function pollNichePresence() {
  if (document.visibilityState !== "visible") return;
  try {
    const rows = await api.get("/api/presence/summary");
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.niche_id)) map.set(r.niche_id, []);
      map.get(r.niche_id).push(r);
    }
    presenceByNiche = map;
    renderNicheRows();
  } catch {
    // pojedynczy nieudany poll pomijamy - kolejny za chwile
  }
}

function startNichePresencePolling() {
  setInterval(pollNichePresence, 6000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pollNichePresence();
  });
  pollNichePresence();
}

// ---------- "kto teraz jest w appce" - maly box przy tytule (obejmuje Ciebie samego,
// w przeciwienstwie do reszty "kto tu jest" - patrz uzasadnienie przy GET /online) ----------
function renderTeamStatus(users) {
  const el = document.getElementById("team-status");
  if (!el) return;
  const onlineCount = users.filter((u) => u.online).length;
  const avatars = users
    .map(
      (u) =>
        `<span class="team-avatar clickable ${u.online ? "online" : "offline"}" data-caller="${escapeHtml(u.display_name)}" title="${escapeHtml(u.display_name)} — ${u.online ? "online" : "offline"} · kliknij po statystyki">${avatarGlyphHtml(u, 30)}</span>`
    )
    .join("");
  el.innerHTML = `<span class="team-status-avatars">${avatars}</span><span class="team-status-count">${onlineCount}/${users.length}</span>`;
  // caly zespol online = wyrazna zielen, ktos brakuje = przygaszony pomarancz, nikogo nie ma =
  // neutralny szary (bez klasy) - patrz .team-status.status-* w style.css
  el.classList.toggle("status-full", users.length > 0 && onlineCount === users.length);
  el.classList.toggle("status-partial", onlineCount > 0 && onlineCount < users.length);
}

async function pollTeamStatus() {
  if (document.visibilityState !== "visible") return;
  try {
    renderTeamStatus(await api.get("/api/presence/online"));
  } catch {
    // pojedynczy nieudany poll pomijamy - kolejny za chwile
  }
}

function startTeamStatusPolling() {
  setInterval(pollTeamStatus, 6000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pollTeamStatus();
  });
  pollTeamStatus();
}

// ---------- #1: statystyki jednej osoby (klik w avatar w pasku online albo w jej wiersz
// na wykresie "Zadzwonione wg osoby") ----------
// Modal budowany raz i doklejany do body - dokladnie tak samo jak panel profilu w auth-widget.js,
// zeby nie trzymac w index.html markupu, ktory przez wiekszosc czasu jest niepotrzebny.

let callerModalEl = null;

function ensureCallerModal() {
  if (callerModalEl) return callerModalEl;
  const el = document.createElement("div");
  el.className = "modal-overlay hidden";
  el.id = "caller-modal";
  el.innerHTML = `<div class="modal caller-modal"><div id="caller-modal-body"></div></div>`;
  el.addEventListener("click", (e) => {
    if (e.target === el || e.target.id === "caller-modal-close") el.classList.add("hidden");
  });
  document.body.appendChild(el);
  callerModalEl = el;
  return el;
}

// pasek w kolorze pozycji (status / nisza) - ten sam ksztalt co "Zadzwonione wg osoby"
function statBarRow(label, count, max, color) {
  const w = max ? Math.round((count / max) * 100) : 0;
  return `
    <div class="caller-bar-row">
      <span style="color:${color}; font-weight:600;">${escapeHtml(label)}</span>
      <div class="caller-bar-track"><div class="caller-bar-fill" style="width:0; background:${color};" data-w="${w}"></div></div>
      <span>${count}</span>
    </div>
  `;
}

function renderCallerStats(s, user) {
  const color = (user && user.color) || (meta && meta.callerColors[s.caller]) || "#6090e0";
  // #12 - pokazujemy KAZDY status z listy (nawet 0), zeby np. brak jeszcze zadnego "Dopiete"
  // nie znikal z wykresu, tylko byl widoczny jako pasek z zerem
  const statuses = s.interestedBreakdown;
  const maxStatus = Math.max(1, ...statuses.map((o) => o.count));
  const maxNiche = Math.max(1, ...s.byNiche.map((n) => n.c));

  const tile = (num, lbl) => `<div class="caller-stat"><div class="num">${num}</div><div class="lbl">${lbl}</div></div>`;

  document.getElementById("caller-modal-body").innerHTML = `
    <div class="caller-modal-head">
      ${user ? avatarGlyphHtml(user, 48) : ""}
      <div>
        <div class="caller-modal-name" style="color:${color}">${escapeHtml(s.caller)}</div>
        <div class="caller-modal-sub">${s.sharePct}% wszystkich telefonów zespołu</div>
      </div>
    </div>

    <div class="caller-stat-grid">
      ${tile(s.called, "Zadzwonionych")}
      ${tile(`${s.calledToday}/${s.dailyGoal}`, isRestDay() ? "Dzisiaj (wolne)" : "Dzisiaj")}
      ${tile(s.calledWeek, "Ostatnie 7 dni")}
      ${tile(s.answered, "Odebranych")}
      ${tile(s.clients, "Dopiętych")}
      ${tile(s.meetsAhead, "Meety przed nami")}
    </div>

    <div class="caller-modal-money-row">
      <div class="caller-modal-money">💰 Wykręcone: <b>${money(s.earned)}</b></div>
      <div class="caller-modal-money">🎯 Success ratio: <b>${s.called ? Math.round((s.clients / s.called) * 100) : 0}%</b></div>
    </div>

    <div class="section-title" style="margin-bottom:2px">Statusy</div>
    <div class="caller-bars">
      ${statuses.length ? statuses.map((o) => statBarRow(o.label, o.count, maxStatus, o.color)).join("") : '<div class="legend-item"><span class="lbl">Jeszcze nic tu nie ma</span></div>'}
    </div>

    <div class="section-title" style="margin-bottom:2px">Zadzwonione wg niszy</div>
    <div class="caller-bars">
      ${s.byNiche.length ? s.byNiche.map((n) => statBarRow(n.name, n.c, maxNiche, n.color || "#6090e0")).join("") : '<div class="legend-item"><span class="lbl">Jeszcze żadnego telefonu</span></div>'}
    </div>

    <div class="actions"><button type="button" class="btn" id="caller-modal-close">Zamknij</button></div>
  `;
  growBars("#caller-modal .caller-bar-fill", 40);
}

async function openCallerStats(name) {
  const el = ensureCallerModal();
  document.getElementById("caller-modal-body").innerHTML = `<div class="empty-state">Liczę…</div>`;
  el.classList.remove("hidden");
  try {
    renderCallerStats(await api.get(`/api/stats/caller/${encodeURIComponent(name)}`), usersByName[name]);
  } catch (err) {
    document.getElementById("caller-modal-body").innerHTML =
      `<div class="empty-state">${escapeHtml(err.message)}</div><div class="actions"><button type="button" class="btn" id="caller-modal-close">Zamknij</button></div>`;
  }
}

// oba miejsca z osobami (pasek online i wykres "wg osoby") przebudowuja sie przy kazdym
// pollingu, wiec nasluch siedzi na kontenerach, nie na samych elementach
for (const id of ["team-status", "donut-row"]) {
  byId(id)?.addEventListener("click", (e) => {
    const target = e.target.closest("[data-caller]");
    if (target) openCallerStats(target.dataset.caller);
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && callerModalEl) callerModalEl.classList.add("hidden");
});

// Nowa nisza: nazwa + opcjonalny plik CSV. Plik -> import; bez pliku -> pusta nisza
// (wszystkie kolumny; zestaw kolumn zawezisz potem w ustawieniach niszy).
const nicheFileInput = byId("niche-file");

function resetNicheFile() {
  nicheFileInput.value = "";
  document.getElementById("niche-file-name").textContent = "Bez pliku — nisza powstanie pusta";
  document.getElementById("niche-file-btn").textContent = "Wybierz plik CSV…";
  document.getElementById("niche-file-clear").hidden = true;
}

async function renderNicheColumnPicker() {
  const box = document.getElementById("niche-columns");
  if (!box) return;
  if (!meta) {
    try {
      meta = await api.get("/api/meta");
    } catch {
      /* serwer i tak przyjmie brak columns = wszystkie */
    }
  }
  box.innerHTML = ((meta && meta.leadColumns) || [])
    .map((c) => `<label class="col-pick"><input type="checkbox" value="${c.key}" checked> ${escapeHtml(c.label)}</label>`)
    .join("");
}

function selectedNicheColumns() {
  return [...document.querySelectorAll("#niche-columns input:checked")].map((el) => el.value);
}

function openModal() {
  document.getElementById("import-error").style.display = "none";
  document.getElementById("import-form").reset();
  resetNicheFile();
  renderNicheColumnPicker();
  document.getElementById("import-modal").classList.remove("hidden");
  document.getElementById("niche-name").focus();
}
function closeModal() {
  document.getElementById("import-modal").classList.add("hidden");
}

if (nicheFileInput) {
  document.getElementById("import-cancel").addEventListener("click", closeModal);
  document.getElementById("import-modal").addEventListener("click", (e) => {
    if (e.target.id === "import-modal") closeModal();
  });

  document.getElementById("niche-file-btn").addEventListener("click", () => nicheFileInput.click());
  document.getElementById("niche-file-clear").addEventListener("click", resetNicheFile);
  nicheFileInput.addEventListener("change", () => {
    const f = nicheFileInput.files[0];
    if (!f) return resetNicheFile();
    document.getElementById("niche-file-name").textContent = f.name;
    document.getElementById("niche-file-btn").textContent = "Zmień plik";
    document.getElementById("niche-file-clear").hidden = false;
  });

  document.getElementById("import-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById("import-error");
    errorEl.style.display = "none";

    const submitBtn = document.getElementById("import-submit");
    submitBtn.disabled = true;
    try {
      const name = document.getElementById("niche-name").value.trim();
      const columns = selectedNicheColumns();
      let niche;
      if (nicheFileInput.files[0]) {
        const fd = new FormData(e.target);
        fd.append("columns", JSON.stringify(columns));
        niche = await api.postForm("/api/niches/import", fd);
      } else {
        niche = await api.post("/api/niches", { name, columns });
      }
      closeModal();
      location.href = `/niche.html?slug=${encodeURIComponent(niche.slug)}`;
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.style.display = "block";
    } finally {
      submitBtn.disabled = false;
    }
  });
}

// ---------- globalna sticky wyszukiwarka leadow ----------
// Szuka po wszystkich niszach naraz (telefon / firma / miasto), klik w wynik = przejscie
// prosto do scheme rozmowy tego leada. Use case: dzwoni nieznany numer -> wpisz -> scheme.
(function initGlobalSearch() {
  const input = document.getElementById("global-search");
  const clearBtn = document.getElementById("global-search-clear");
  const resultsBox = document.getElementById("global-search-results");
  if (!input) return;

  const debounce = (fn, ms) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };

  let items = [];
  let activeIdx = -1;
  let seq = 0; // odrzuca wyniki starszych, wolniejszych zapytan

  function close() {
    resultsBox.classList.add("hidden");
    resultsBox.innerHTML = "";
    items = [];
    activeIdx = -1;
  }

  function go(idx) {
    const it = items[idx];
    if (it) location.href = "/script.html?leadId=" + it.id;
  }

  function render() {
    if (!items.length) {
      resultsBox.innerHTML = `<div class="sr-empty">Brak wyników</div>`;
    } else {
      resultsBox.innerHTML = items
        .map(
          (it, i) => `
        <button type="button" class="sr-item ${i === activeIdx ? "active" : ""}" data-idx="${i}">
          <div class="sr-company">${escapeHtml(it.company_name || "—")}</div>
          <div class="sr-meta">${escapeHtml(it.phone || "brak numeru")} · ${escapeHtml(it.city || "—")} · ${escapeHtml(it.niche_name)}</div>
        </button>`
        )
        .join("");
    }
    resultsBox.classList.remove("hidden");
  }

  const search = debounce(async (q) => {
    const mySeq = ++seq;
    try {
      const rows = await api.get("/api/leads/search?q=" + encodeURIComponent(q));
      if (mySeq !== seq) return;
      items = rows;
      activeIdx = -1;
      render();
    } catch {
      /* cicho - na dashboardzie lepszy brak podpowiedzi niz alert */
    }
  }, 200);

  input.addEventListener("input", () => {
    const q = input.value.trim();
    clearBtn.classList.toggle("hidden", !q);
    if (q.length < 2) return close();
    search(q);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      close();
      input.blur();
    } else if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % items.length;
      render();
    } else if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + items.length) % items.length;
      render();
    } else if (e.key === "Enter" && items.length) {
      e.preventDefault();
      go(activeIdx >= 0 ? activeIdx : 0);
    }
  });

  resultsBox.addEventListener("click", (e) => {
    const btn = e.target.closest(".sr-item");
    if (btn) go(Number(btn.dataset.idx));
  });

  clearBtn.addEventListener("click", () => {
    input.value = "";
    clearBtn.classList.add("hidden");
    close();
    input.focus();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#global-search-bar")) close();
  });
})();

pingOnlinePresence(); // "jestem na dashboardzie" - patrz auth-widget.js

async function loadAll() {
  const start = byId("upcoming-panel");
  const nfc = start && api.get("/api/nfc").catch(() => null);
  await Promise.all([loadStats(), byId("niche-grid") && loadNiches(), nfc]);
  if (!start) return;
  [lastNfc] = await Promise.all([nfc, authReady]);
  await loadUpcoming();
}

// Powrot "wstecz" z niszy/scheme oddaje strone z bfcache - ze statystykami sprzed wyjscia.
// Dociagamy je same, zeby nie trzeba bylo dodatkowo odswiezac recznie.
window.addEventListener("pageshow", (e) => {
  const mine = byId("upcoming-mine-toggle");
  if (mine) showOnlyMine = mine.checked = true; // takze po "wstecz" i gdy przegladarka pamieta stary stan
  if (e.persisted && meta) loadAll().catch(() => {});
});

// przelacznik nad "Najblizsze": Wszystko / Cold Call / Karty NFC
document.addEventListener("appchange", () => {
  if (lastStats) loadUpcoming().catch(() => {});
});

(async () => {
  const [metaRes, usersRes] = await Promise.all([api.get("/api/meta"), api.get("/api/users")]);
  meta = metaRes;
  usersByName = Object.fromEntries(usersRes.map((u) => [u.display_name, u]));
  await loadAll();
  if (byId("niche-grid")) startNichePresencePolling();
  startTeamStatusPolling();
})();
