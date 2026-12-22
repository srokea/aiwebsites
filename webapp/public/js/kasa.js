// Kasa. Wszystkie pieniadze w jednym miejscu, w zakladkach:
//   #przeglad    - ile mamy i skad,
//   #rozliczenia - kto jeszcze ma zaplacic: wystaw rachunek -> wyslij -> pieniadze przyszly
//                  (server/settle.js laczy rachunki z umow i naleznosci dopietych leadow),
//   #historia    - co juz wplynelo i wyplynelo + reczne wpisy (koszty subskrypcji dopisuja sie same),
//   #podatki     - limity i dane na rachunkach (dane-rachunki.js).
// Podsumowanie (przychod / koszty / bilans) = te same liczby co panel na dashboardzie.
// Pasek na gorze (Cold Call / Karty NFC) zaweza wykres, sumy, platnosci i wpisy do jednej aplikacji.
// Podzial per osoba i limit podatkowy zawsze licza calosc - tak dziala umowa i ulga.

const listEl = document.getElementById("tx-list");
const summaryEl = document.getElementById("ledger-summary");
const splitSection = document.getElementById("split-section");
const splitGridEl = document.getElementById("split-grid");
const taxSection = document.getElementById("tax-section");
const taxCardEl = document.getElementById("tax-card");
const settleEl = document.getElementById("settle");
const pricesSection = document.getElementById("prices-section");
const pricesListEl = document.getElementById("prices-list");
const form = document.getElementById("tx-form");
const errEl = document.getElementById("tx-error");
const dateInput = document.getElementById("tx-date");

const OLD_TABS = { "#platnosci": "#rozliczenia", "#wpisy": "#historia" }; // zakladki sprzed 22.12.2026
if (OLD_TABS[location.hash]) history.replaceState(null, "", OLD_TABS[location.hash]);
const tabs = pageTabs(document.getElementById("kasa-tabs"), [
  ["przeglad", "Przegląd"],
  ["rozliczenia", "Do rozliczenia"],
  ["historia", "Historia"],
  ["podatki", "Podatki"],
]);
const APP_OPTIONS = [...APP_VIEWS.map((a) => [a.value, a.label]), ["inne", "Inne"]];
const appOptionsHtml = (value) => APP_OPTIONS.map(([v, l]) => `<option value="${v}"${v === value ? " selected" : ""}>${l}</option>`).join("");
const inApp = (row) => currentApp() === "all" || row.app === currentApp();
const txAppSelect = document.getElementById("tx-app");
const syncFormApp = () => (txAppSelect.innerHTML = appOptionsHtml(currentApp() === "all" ? "inne" : currentApp()));

const zl = (n) => `${Number(n).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`;

function fmtDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function fmtPeriod(period) {
  const [y, m] = period.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString("pl-PL", { month: "long", year: "numeric" });
}

function renderSummary(s) {
  summaryEl.innerHTML = `
    <div class="ledger-summary-item"><span class="ledger-lbl">Łączny przychód</span><span class="ledger-val pos">${zl(s.income)}</span></div>
    <div class="ledger-summary-item"><span class="ledger-lbl">Łączne koszty</span><span class="ledger-val neg">${zl(s.expense)}</span></div>
    <div class="ledger-summary-item"><span class="ledger-lbl">Bilans</span><span class="ledger-val ${s.balance >= 0 ? "pos" : "neg"}">${zl(s.balance)}</span></div>`;
}

// skad pieniadze: jedna karta na aplikacje (tylko w widoku "Wszystko")
function renderMoneyApps(byApp) {
  const el = document.getElementById("money-apps");
  if (currentApp() !== "all" || !byApp) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = `
    <div class="section-title">Skąd pieniądze</div>
    <div class="money-apps">${APP_OPTIONS.map(([v, label]) => {
      const m = byApp[v];
      return `
      <div class="money-app money-app--${v}">
        <div class="money-app-name">${label}</div>
        <div class="money-app-balance ${m.balance >= 0 ? "pos" : "neg"}">${zl(m.balance)}</div>
        <div class="split-lines">
          <div><span>Przychód</span><span>${zl(m.income)}</span></div>
          <div><span>Koszty</span><span>${zl(m.expense)}</span></div>
          <div><span>Klienci</span><span>${m.clients}</span></div>
        </div>
      </div>`;
    }).join("")}</div>`;
}

function renderSplit(pp) {
  if (!pp || currentApp() !== "all" || !pp.people || pp.people.length < 2) {
    splitSection.hidden = true;
    splitGridEl.innerHTML = "";
    return;
  }
  splitSection.hidden = false;
  const frac = pp.splitCount === 2 ? "½" : `1/${pp.splitCount}`;
  const cards = pp.people
    .map(
      (p) => `
      <div class="split-card" style="--split-color:${escapeHtml(p.color || "var(--border)")}">
        <div class="split-name">${escapeHtml(p.person)}</div>
        <div class="split-profit ${p.profit >= 0 ? "pos" : "neg"}">${zl(p.profit)}</div>
        <div class="split-lines">
          <div><span>Wdrożenia (Twoi klienci)</span><span class="pos">+${zl(p.onetime)}</span></div>
          <div><span>Wspólny przychód (${frac})</span><span class="pos">+${zl(p.sharedIncome)}</span></div>
          <div><span>Wspólne koszty (${frac})</span><span class="neg">−${zl(p.sharedExpense)}</span></div>
        </div>
      </div>`
    )
    .join("");
  const note = pp.unassignedOnetime
    ? `<div class="split-note">+ ${zl(pp.unassignedOnetime)} z wdrożeń bez przypisanej osoby (lead bez „Kto dzwonił”) — nie wchodzi do żadnego udziału.</div>`
    : "";
  splitGridEl.innerHTML = cards + note;
}

// Limity podatkowe: licznik ulgi dla mlodych (rachunki oplacone w roku) + do kiedy dziala zwolnienie
function renderTax(t) {
  if (!t) {
    taxSection.hidden = true;
    taxCardEl.innerHTML = "";
    return;
  }
  taxSection.hidden = false;
  const limitTxt = `${Number(t.limit).toLocaleString("pl-PL", { maximumFractionDigits: 0 })} zł`;
  const bar = Math.min(100, t.percent);
  const limitMsg = { warn: "tax-msg--warn", over: "tax-msg--over" }[t.level];
  const msg =
    t.level === "warn"
      ? `Zbliżacie się do limitu. Powyżej ${limitTxt} klient musi pobierać zaliczkę na PIT (12%), a klauzula o zwolnieniu na rachunku przestaje być prawdziwa.`
      : t.level === "over"
        ? "Limit przekroczony — od kolejnego rachunku bez klauzuli o zwolnieniu z PIT. Skonsultuj z księgową."
        : "";
  const until = t.exemption.ok
    ? `Zwolnienie działa do: <strong>${escapeHtml(fmtDate(t.exemptUntil))}</strong>`
    : `Zwolnienie już nie działa: ${t.exemption.problems.map(escapeHtml).join("; ")}`;
  taxCardEl.className = `tax-card tax-card--${t.level}`;
  taxCardEl.innerHTML = `
    <div class="tax-title">Ulga dla młodych: ${zl(t.paid)} z ${limitTxt} w ${t.year} (${String(t.percent).replace(".", ",")}%)</div>
    <div class="tax-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(bar)}"><span style="width:${bar}%"></span></div>
    <div class="tax-pending">wystawione, jeszcze nieopłacone: ${zl(t.pending)}</div>
    ${msg ? `<div class="tax-msg ${limitMsg}">${escapeHtml(msg)}</div>` : ""}
    <div class="tax-until">${until}</div>
    <div class="tax-note">Licznik bierze tylko rachunki z aplikacji. Inne przychody z umów zlecenia/pracy w tym roku też wliczają się do limitu.</div>`;
}

// ---------- Do rozliczenia ----------

const SETTLE_STEPS = [
  { key: "issue", title: "Wystaw rachunek", hint: "Należy się nam zapłata, a klient nie dostał jeszcze rachunku." },
  { key: "send", title: "Wyślij klientowi", hint: "Rachunek jest gotowy, ale leży u nas." },
  { key: "money", title: "Czekamy na pieniądze", hint: "Gdy przelew dojdzie, kliknij „Pieniądze przyszły”. Kwota sama wpadnie do Historii." },
];

function settleActions(r) {
  const paid = (cls) => `<button type="button" class="btn ${cls}" data-paid>Pieniądze przyszły</button>`;
  if (r.step === "issue") {
    const q = `id=${r.client_id}&wystaw=${r.contract_id}&kind=${r.kind}${r.period ? `&period=${r.period}` : ""}`;
    return `<button type="button" class="settle-quiet" data-no-bill title="Np. darmowy miesiąc albo rozliczone inaczej">Bez rachunku</button>
      <a class="btn primary" href="/klient.html?${q}">Wystaw</a>`;
  }
  if (r.step === "send") {
    return `<a class="settle-quiet" href="/rachunek.html?id=${r.bill_id}" target="_blank">Podgląd</a>
      <button type="button" class="settle-quiet" data-sent title="Dałem do ręki albo wysłałem z innej skrzynki">Już wysłany</button>
      <button type="button" class="btn primary" data-mail>Wyślij mailem</button>`;
  }
  return `${r.bill_id ? `<a class="settle-quiet" href="/rachunek.html?id=${r.bill_id}" target="_blank">Podgląd</a>` : `<button type="button" class="settle-quiet" data-no-money>Nie zapłaci</button>`}
    ${paid("primary")}`;
}

function settleNote(r) {
  const chip = (text) => `<span class="settle-late">${text}</span>`;
  if (r.moneyIn) return "pieniądze już są w Kasie";
  if (r.step === "issue") return r.late ? chip("zaległy") : "";
  if (!r.bill_id) return `bez rachunku${r.late ? ` ${chip("zaległe")}` : ""}`;
  return r.late ? chip(`termin minął ${clDate(r.due_on)}`) : `termin ${clDate(r.due_on)}`;
}

let settleRows = [];
function renderSettle(rows) {
  settleRows = rows;
  if (!rows.length) {
    settleEl.innerHTML = `<div class="empty-state">Wszystko rozliczone. Nikt nie zalega.</div>`;
    return;
  }
  settleEl.innerHTML = SETTLE_STEPS.map((s, i) => {
    const list = rows.filter((r) => r.step === s.key);
    const byClient = new Map();
    for (const r of list) byClient.set(r.client, [...(byClient.get(r.client) || []), r]);
    const sum = list.reduce((n, r) => n + (r.moneyIn ? 0 : r.amount), 0);
    return `
      <section class="settle-step${list.length ? "" : " is-empty"}">
        <header><span class="settle-no">${i + 1}</span><div><h2>${s.title}</h2><p>${list.length ? s.hint : "Nic tu nie czeka."}</p></div>${list.length ? `<b>${zl(sum)}</b>` : ""}</header>
        ${[...byClient]
          .map(
            ([client, items]) => `<div class="settle-client">
              <h3>${items[0].client_id ? `<a href="/klient.html?id=${items[0].client_id}">${escapeHtml(client)}</a>` : escapeHtml(client)}</h3>
              ${items
                .map((r) => {
                  const what = r.bill_id ? r.detail.split(" · ")[0] : `${r.detail}${r.kind === "monthly" ? ` za ${fmtPeriod(r.period)}` : ""}`;
                  return `<div class="settle-row" data-row="${settleRows.indexOf(r)}">
                    <span class="settle-what">${escapeHtml(what)} <small>${settleNote(r)}</small></span>
                    <span class="settle-amount">${zl(r.amount)}</span>
                    <span class="settle-actions">${settleActions(r)}</span>
                  </div>`;
                })
                .join("")}
            </div>`
          )
          .join("")}
      </section>`;
  }).join("");
}

settleEl.addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const r = settleRows[btn.closest("[data-row]").dataset.row];
  const has = (k) => k in btn.dataset;
  try {
    if (has("mail")) return await openBillMail(r.bill_id, load);
    if (has("paid") && r.bill_id) return openPaid(r);
    if (has("noBill") && !confirm("Nie wystawiać tego rachunku? Jeśli klient ma zapłacić, wpłata przejdzie do „Czekamy na pieniądze”.")) return;
    if (has("noMoney") && !confirm("Skreślić tę wpłatę? Nie wróci na listę.")) return;
    btn.disabled = true;
    if (has("noBill")) await api.post(`/api/clients/contracts/${r.contract_id}/skip`, { kind: r.kind, period: r.period });
    else if (has("sent")) await api.post(`/api/clients/bills/${r.bill_id}/sent`, {});
    else for (const id of r.dues) await api.post(`/api/finance/dues/${id}/${has("paid") ? "confirm" : "skip"}`, {});
    await load();
  } catch (err) {
    alert("Nie udało się: " + err.message);
    btn.disabled = false;
  }
});

// oplacony rachunek: data wplywu liczy sie do limitu podatkowego, wiec pytamy o nia
const paidModal = document.getElementById("paid-modal");
let paidBill = null;
function openPaid(r) {
  paidBill = r.bill_id;
  document.getElementById("paid-what").textContent = `${r.client}, ${r.detail}`;
  document.getElementById("paid-date").value = clToday();
  paidModal.classList.remove("hidden");
}
const closePaid = () => paidModal.classList.add("hidden");
document.getElementById("paid-cancel").addEventListener("click", closePaid);
paidModal.addEventListener("click", (e) => e.target === paidModal && closePaid());
document.addEventListener("keydown", (e) => e.key === "Escape" && closePaid());
document.getElementById("paid-save").addEventListener("click", async () => {
  try {
    await api.post(`/api/clients/bills/${paidBill}/paid`, { paid_on: document.getElementById("paid-date").value });
    closePaid();
    await load();
  } catch (err) {
    alert("Nie udało się: " + err.message);
  }
});

// #6 - ceny klientow: domyslnie 300 zl wdrozenie + 100 zl/mies., kazdego mozna nadpisac
let clientsPricing = [];
let editingPriceId = null;
const plainNum = (n) => String(Number(n)).replace(".", ",");

function renderPrices() {
  if (!clientsPricing.length || !["all", "coldcall"].includes(currentApp())) {
    pricesSection.hidden = true;
    pricesListEl.innerHTML = "";
    return;
  }
  pricesSection.hidden = false;
  pricesListEl.innerHTML = clientsPricing
    .map((c) => {
      const head = `
        <span class="prices-company">${escapeHtml(c.company)}${c.caller ? `<span class="prices-caller"> · ${escapeHtml(c.caller)}</span>` : ""}</span>`;
      // cena z podpisanej umowy (modul Klienci) - zmienia sie w karcie klienta, nie tutaj
      if (c.contract) {
        return `
        <div class="prices-row">
          ${head}
          <span class="prices-val">${zl(c.onetime)} + ${zl(c.monthly)}/mies. <span class="prices-custom">z umowy ${escapeHtml(c.contract)}</span></span>
          <a class="btn prices-btn" href="/klient.html?id=${c.client_id}">Karta klienta</a>
        </div>`;
      }
      if (c.lead_id !== editingPriceId) {
        return `
        <div class="prices-row">
          ${head}
          <span class="prices-val">${zl(c.onetime)} + ${zl(c.monthly)}/mies.${c.custom ? ` <span class="prices-custom">indywidualna</span>` : ""}</span>
          <button type="button" class="btn prices-btn" data-price-edit="${c.lead_id}">Edytuj</button>
        </div>`;
      }
      return `
        <div class="prices-row prices-row--edit" data-lead="${c.lead_id}">
          ${head}
          <label class="prices-field">Wdrożenie <input type="text" inputmode="decimal" class="pr-onetime" value="${plainNum(c.onetime)}"> zł</label>
          <label class="prices-field">Abonament <input type="text" inputmode="decimal" class="pr-monthly" value="${plainNum(c.monthly)}"> zł/mies.</label>
          <label class="prices-apply"><input type="checkbox" class="pr-apply"> popraw też już potwierdzone wpisy</label>
          <span class="prices-actions">
            <button type="button" class="btn primary prices-btn" data-price-save="${c.lead_id}">Zapisz</button>
            ${c.custom ? `<button type="button" class="btn prices-btn" data-price-reset="${c.lead_id}">Domyślna (300 + 100)</button>` : ""}
            <button type="button" class="btn prices-btn" data-price-cancel>Anuluj</button>
          </span>
        </div>`;
    })
    .join("");
}

pricesListEl.addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-price-edit]");
  const save = e.target.closest("[data-price-save]");
  const reset = e.target.closest("[data-price-reset]");
  if (edit) {
    editingPriceId = Number(edit.dataset.priceEdit);
    renderPrices();
    pricesListEl.querySelector(".pr-monthly")?.focus();
    return;
  }
  if (e.target.closest("[data-price-cancel]")) {
    editingPriceId = null;
    renderPrices();
    return;
  }
  if (!save && !reset) return;
  const row = (save || reset).closest(".prices-row");
  const leadId = Number(row.dataset.lead);
  const applyConfirmed = row.querySelector(".pr-apply").checked;
  // puste pola = cena domyslna (serwer trzyma wtedy NULL)
  const body = reset
    ? { onetime: "", monthly: "", applyConfirmed }
    : { onetime: row.querySelector(".pr-onetime").value, monthly: row.querySelector(".pr-monthly").value, applyConfirmed };
  (save || reset).disabled = true;
  try {
    const b = await api.put(`/api/finance/clients/${leadId}/pricing`, body);
    editingPriceId = null;
    applyBundle(b);
  } catch (err) {
    alert("Błąd zapisu ceny: " + err.message);
    (save || reset).disabled = false;
  }
});

pricesListEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches(".pr-onetime, .pr-monthly")) {
    e.target.closest(".prices-row").querySelector("[data-price-save]").click();
  } else if (e.key === "Escape") {
    editingPriceId = null;
    renderPrices();
  }
});

function renderList(rows) {
  if (!rows.length) {
    listEl.innerHTML = `<div class="empty-state">${currentApp() === "all" ? "Jeszcze nic tu nie ma. Wpisy pojawiają się, gdy klikniesz „Pieniądze przyszły” w Do rozliczenia albo dodasz coś ręcznie." : `Brak wpisów z „${escapeHtml(appLabel(currentApp()))}”.`}</div>`;
    return;
  }
  listEl.innerHTML = rows
    .map((t) => {
      const income = t.category === "przychod";
      return `
      <div class="tx-row ${t.auto ? "tx-row--auto" : ""}">
        <span class="tx-date">${fmtDate(t.occurred_on)}</span>
        <span class="tx-desc">${escapeHtml(t.description || "—")}${t.auto ? ' <span class="tx-tag">auto</span>' : ""}</span>
        <span class="tx-by">${escapeHtml(t.created_by || "")}</span>
        <select class="tx-app app-chip app-chip--${t.app}" data-tx-app="${t.id}" title="Skąd ten wpis" aria-label="Skąd ten wpis">${appOptionsHtml(t.app)}</select>
        <span class="tx-amount ${income ? "pos" : "neg"}">${income ? "+" : "−"}${zl(t.amount)}</span>
        ${t.auto ? '<span class="tx-del-slot"></span>' : `<button type="button" class="tx-del" data-del="${t.id}" title="Usuń wpis">✕</button>`}
      </div>`;
    })
    .join("");
}

// ---------- wykres net worth w czasie (jeden szereg: skumulowany bilans) ----------
let nwGranularity = "month";
let nwFrom = "";
let nwTo = "";
try {
  nwGranularity = localStorage.getItem("nw-gran") || "month";
  nwFrom = localStorage.getItem("nw-from") || "";
  nwTo = localStorage.getItem("nw-to") || "";
} catch {
  /* prywatne okno itp. */
}
let nwTransactions = [];

const NW_P = { x0: 46, x1: 672, y0: 12, y1: 168, h: 200, w: 680 }; // geometria plot area w viewBox

function nwKey(iso, g) {
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, "0");
  if (g === "year") return `${d.getFullYear()}`;
  if (g === "month") return `${d.getFullYear()}-${p(d.getMonth() + 1)}`;
  if (g === "week") {
    const mon = new Date(d);
    mon.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // poniedzialek tego tygodnia
    return `${mon.getFullYear()}-${p(mon.getMonth() + 1)}-${p(mon.getDate())}`;
  }
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nwNextKey(key, g) {
  if (g === "year") return `${Number(key) + 1}`;
  const [y, m, day] = key.split("-").map(Number);
  if (g === "month") {
    const d = new Date(y, m - 1 + 1, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  const step = g === "week" ? 7 : 1;
  const d = new Date(y, m - 1, day + step);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nwLabel(key, g) {
  if (g === "year") return key;
  const [y, m, day] = key.split("-").map(Number);
  if (g === "month") return `${["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"][m - 1]} ${String(y).slice(2)}`;
  return `${String(day).padStart(2, "0")}.${String(m).padStart(2, "0")}`;
}
// zakres kalendarzowy okresu (YYYY-MM-DD .. YYYY-MM-DD) - do filtrowania po wybranej dacie od/do
function nwKeyRange(key, g) {
  if (g === "year") return { start: `${key}-01-01`, end: `${key}-12-31` };
  if (g === "month") {
    const [y, m] = key.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return { start: `${key}-01`, end: `${key}-${String(last).padStart(2, "0")}` };
  }
  if (g === "week") {
    const [y, m, d] = key.split("-").map(Number);
    const end = new Date(y, m - 1, d + 6);
    const p = (n) => String(n).padStart(2, "0");
    return { start: key, end: `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}` };
  }
  return { start: key, end: key };
}

// szereg: dla kazdego okresu od pierwszej transakcji do dzis -> skumulowany bilans na koniec okresu
function nwBuildSeries(transactions, g) {
  const txs = transactions
    .filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.occurred_on))
    .map((t) => ({ date: t.occurred_on, delta: t.category === "przychod" ? t.amount : -t.amount }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (txs.length < 2) return [];

  const pts = [];
  let bal = 0;
  for (const t of txs) {
    bal += t.delta;
    pts.push({ key: nwKey(t.date, g), bal });
  }

  const todayKey = nwKey(new Date().toISOString().slice(0, 10), g);
  const series = [];
  let ptr = 0;
  let carried = 0;
  for (let k = pts[0].key; ; k = nwNextKey(k, g)) {
    while (ptr < pts.length && pts[ptr].key <= k) carried = pts[ptr++].bal;
    series.push({ key: k, label: nwLabel(k, g), bal: carried });
    if (k >= todayKey || series.length > 400) break;
  }
  return series;
}

function renderNetworthChart() {
  const host = document.getElementById("networth-plot");
  const capEl = document.getElementById("networth-caption");
  if (!host) return;
  let s = nwBuildSeries(nwTransactions, nwGranularity);

  if (s.length === 0) {
    host.innerHTML = `<div class="networth-empty">Za mało wpisów, żeby narysować wykres.</div>`;
    capEl.textContent = "";
    return;
  }

  // wybrany zakres dat (od/do) - tniemy szereg do okna, ale skumulowany bilans pierwszego
  // widocznego punktu zostaje prawdziwy (uwzglednia wszystko, co bylo wczesniej)
  let from = nwFrom;
  let to = nwTo;
  if (from && to && from > to) [from, to] = [to, from];
  if (from || to) {
    s = s.filter((d) => {
      const { start, end } = nwKeyRange(d.key, nwGranularity);
      return (!from || end >= from) && (!to || start <= to);
    });
    if (s.length === 0) {
      host.innerHTML = `<div class="networth-empty">Brak wpisów w wybranym zakresie dat.</div>`;
      capEl.textContent = "";
      return;
    }
  }

  // jeden okres (np. widok roczny w pierwszym roku) - rysujemy plaska linie zamiast komunikatu
  if (s.length === 1) s = [s[0], { ...s[0] }];

  const bals = s.map((d) => d.bal);
  let dmin = Math.min(...bals);
  let dmax = Math.max(...bals);
  if (dmin === dmax) {
    dmin -= 1;
    dmax += 1;
  }
  const padY = (dmax - dmin) * 0.12;
  dmin -= padY;
  dmax += padY;
  if (dmin > 0 && dmin < dmax * 0.5) dmin = 0;

  const { x0, x1, y0, y1, w, h } = NW_P;
  const X = (i) => (s.length === 1 ? (x0 + x1) / 2 : x0 + (i / (s.length - 1)) * (x1 - x0));
  const Y = (v) => y1 - ((v - dmin) / (dmax - dmin)) * (y1 - y0);

  const linePts = s.map((d, i) => `${X(i).toFixed(1)},${Y(d.bal).toFixed(1)}`).join(" ");
  const areaD = `M ${X(0).toFixed(1)},${y1} L ${linePts.replace(/ /g, " L ")} L ${X(s.length - 1).toFixed(1)},${y1} Z`;

  // 4 poziome linie siatki + etykiety zl
  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const v = dmin + (i / 4) * (dmax - dmin);
    const y = Y(v).toFixed(1);
    grid += `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" class="nw-grid"/>`;
    grid += `<text x="${x0 - 6}" y="${y}" class="nw-ylabel">${Math.round(v).toLocaleString("pl-PL")}</text>`;
  }
  const zeroLine =
    dmin < 0 && dmax > 0 ? `<line x1="${x0}" y1="${Y(0).toFixed(1)}" x2="${x1}" y2="${Y(0).toFixed(1)}" class="nw-zero"/>` : "";

  // ~5 etykiet osi X
  let xlabels = "";
  const step = Math.max(1, Math.round((s.length - 1) / 4));
  for (let i = 0; i < s.length; i += step) {
    xlabels += `<text x="${X(i).toFixed(1)}" y="${h - 6}" class="nw-xlabel">${s[i].label}</text>`;
  }

  // peak i dolek
  const iMax = bals.indexOf(Math.max(...bals));
  const iMin = bals.indexOf(Math.min(...bals));
  const marker = (i, cls) => {
    const anchor = i === 0 ? "start" : i === s.length - 1 ? "end" : "middle";
    return (
      `<circle cx="${X(i).toFixed(1)}" cy="${Y(bals[i]).toFixed(1)}" r="3.5" class="nw-dot ${cls}"/>` +
      `<text x="${X(i).toFixed(1)}" y="${(Y(bals[i]) + (cls === "peak" ? -8 : 14)).toFixed(1)}" text-anchor="${anchor}" class="nw-mlabel">${Math.round(bals[i]).toLocaleString("pl-PL")} zł</text>`
    );
  };

  host.innerHTML = `
    <svg class="nw-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Ile mamy na czysto w czasie">
      ${grid}${zeroLine}
      <path d="${areaD}" class="nw-area"/>
      <polyline points="${linePts}" class="nw-line"/>
      ${iMax !== iMin ? marker(iMax, "peak") + marker(iMin, "dip") : ""}
      ${xlabels}
      <line class="nw-cross" id="nw-cross" x1="0" y1="${y0}" x2="0" y2="${y1}" style="display:none"/>
      <circle class="nw-hoverdot" id="nw-hoverdot" r="4" style="display:none"/>
      <rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="transparent" id="nw-hit"/>
    </svg>
    <div class="nw-tip" id="nw-tip" hidden></div>
  `;

  const first = s[0].bal;
  const last = s[s.length - 1].bal;
  const diff = last - first;
  capEl.innerHTML = `Teraz: <b>${zl(last)}</b> · w tym okresie <span class="${diff >= 0 ? "pos" : "neg"}">${diff >= 0 ? "▲" : "▼"} ${zl(Math.abs(diff))}</span>`;

  // hover
  const svg = host.querySelector(".nw-svg");
  const hit = host.querySelector("#nw-hit");
  const cross = host.querySelector("#nw-cross");
  const hdot = host.querySelector("#nw-hoverdot");
  const tip = host.querySelector("#nw-tip");
  hit.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const svgX = ((e.clientX - r.left) / r.width) * w;
    let i = Math.round(((svgX - x0) / (x1 - x0)) * (s.length - 1));
    i = Math.max(0, Math.min(s.length - 1, i));
    const px = X(i);
    const py = Y(s[i].bal);
    cross.setAttribute("x1", px);
    cross.setAttribute("x2", px);
    cross.style.display = "";
    hdot.setAttribute("cx", px);
    hdot.setAttribute("cy", py);
    hdot.style.display = "";
    tip.hidden = false;
    tip.innerHTML = `<span class="nw-tip-k">${s[i].label}</span><span class="nw-tip-v">${zl(s[i].bal)}</span>`;
    const leftPct = (px / w) * 100;
    tip.style.left = `${Math.max(4, Math.min(88, leftPct))}%`;
  });
  hit.addEventListener("mouseleave", () => {
    cross.style.display = "none";
    hdot.style.display = "none";
    tip.hidden = true;
  });
}

const nwSaveLS = (k, v) => {
  try {
    v ? localStorage.setItem(k, v) : localStorage.removeItem(k);
  } catch {
    /* ignoruj */
  }
};

document.getElementById("networth-gran").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-g]");
  if (!btn) return;
  nwGranularity = btn.dataset.g;
  nwSaveLS("nw-gran", nwGranularity);
  [...e.currentTarget.children].forEach((b) => b.classList.toggle("active", b === btn));
  renderNetworthChart();
});

const nwFromInput = document.getElementById("nw-from");
const nwToInput = document.getElementById("nw-to");
const nwClearBtn = document.getElementById("nw-range-clear");

function nwSyncRangeUI() {
  nwFromInput.value = nwFrom;
  nwToInput.value = nwTo;
  nwClearBtn.hidden = !nwFrom && !nwTo;
}
nwFromInput.addEventListener("change", () => {
  nwFrom = nwFromInput.value;
  nwSaveLS("nw-from", nwFrom);
  nwSyncRangeUI();
  renderNetworthChart();
});
nwToInput.addEventListener("change", () => {
  nwTo = nwToInput.value;
  nwSaveLS("nw-to", nwTo);
  nwSyncRangeUI();
  renderNetworthChart();
});
nwClearBtn.addEventListener("click", () => {
  nwFrom = "";
  nwTo = "";
  nwSaveLS("nw-from", "");
  nwSaveLS("nw-to", "");
  nwSyncRangeUI();
  renderNetworthChart();
});

let lastBundle = null;

function applyBundle(b) {
  lastBundle = b;
  nwTransactions = (b.transactions || []).filter(inApp);
  const dates = nwTransactions.map((t) => t.occurred_on).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (dates.length) {
    nwFromInput.min = nwToInput.min = dates[0];
    nwFromInput.max = nwToInput.max = new Date().toISOString().slice(0, 10);
  }
  nwSyncRangeUI();
  renderNetworthChart();
  document.querySelectorAll("#networth-gran button").forEach((b2) => b2.classList.toggle("active", b2.dataset.g === nwGranularity));
  renderSummary(currentApp() === "all" ? b.summary : b.byApp[currentApp()]);
  renderMoneyApps(b.byApp);
  renderSplit(b.perPerson);
  renderTax(b.taxLimits);
  const settle = b.settle.filter(inApp);
  renderSettle(settle);
  tabs.badge("rozliczenia", settle.length);
  clientsPricing = b.clients || [];
  renderPrices();
  renderList((b.transactions || []).filter(inApp));
}

document.addEventListener("appchange", () => {
  syncFormApp();
  if (lastBundle) applyBundle(lastBundle);
});

async function load() {
  try {
    applyBundle(await api.get("/api/transactions"));
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.style.display = "none";
  const body = {
    occurred_on: dateInput.value,
    description: document.getElementById("tx-desc").value,
    amount: document.getElementById("tx-amount").value,
    category: form.querySelector('input[name="tx-cat"]:checked').value,
    app: txAppSelect.value,
  };
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    applyBundle(await api.post("/api/transactions", body));
    document.getElementById("tx-desc").value = "";
    document.getElementById("tx-amount").value = "";
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = "block";
  } finally {
    btn.disabled = false;
  }
});

listEl.addEventListener("change", async (e) => {
  const sel = e.target.closest("[data-tx-app]");
  if (!sel) return;
  try {
    applyBundle(await api.patch(`/api/transactions/${sel.dataset.txApp}`, { app: sel.value }));
  } catch (err) {
    alert("Nie udało się zapisać: " + err.message);
    applyBundle(lastBundle);
  }
});

listEl.addEventListener("click", async (e) => {
  const del = e.target.closest("[data-del]");
  if (!del) return;
  if (!confirm("Usunąć ten wpis?")) return;
  try {
    applyBundle(await api.del(`/api/transactions/${del.dataset.del}`));
  } catch (err) {
    alert("Nie udało się usunąć: " + err.message);
  }
});

// domyslna data = dzis (lokalnie)
(() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  dateInput.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();

syncFormApp();
load();
