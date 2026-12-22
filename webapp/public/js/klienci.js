// Lista klientow (modul "Klienci i umowy"): kto ile ma do konca umowy - posortowane od
// najblizszego konca, zeby od razu bylo widac, z kim rozmawiac o przedluzeniu. Na gorze suma
// abonamentow z aktywnych umow i dopiete leady, ktore nie maja jeszcze karty klienta.

const listEl = document.getElementById("cl-list");
const summaryEl = document.getElementById("clients-summary");
const candidatesEl = document.getElementById("cl-candidates");
let meta = null;
let candidates = [];
let data = null; // ostatnia odpowiedz /api/clients

// rachunki mieszkaja teraz w Kasie - stare zakladki i linki maja trafic we wlasciwe miejsce
if (location.hash === "#rachunki") location.replace("/kasa.html#rozliczenia");

function renderSummary(d) {
  const app = currentApp();
  const mine = d.clients.filter((c) => app === "all" || c.app === app);
  const sum = app === "all" ? d.monthlySum : mine.reduce((s, c) => s + c.monthly, 0);
  const active = app === "all" ? d.activeCount : mine.reduce((s, c) => s + c.active_contracts, 0);
  summaryEl.innerHTML = `
    <div class="ledger-summary-item">
      <span class="ledger-lbl">Abonamenty / mies.</span>
      <span class="ledger-val pos">${clZl(sum)}</span>
      <span class="cl-summary-sub">z ${active} ${active === 1 ? "aktywnej umowy" : "aktywnych umów"}</span>
    </div>
    <div class="ledger-summary-item">
      <span class="ledger-lbl">Klienci</span>
      <span class="ledger-val">${mine.length}</span>
      <span class="cl-summary-sub">${app === "all" ? "razem" : escapeHtml(appLabel(app))}</span>
    </div>`;
}

// Umowy do przedluzenia: znikaja same, gdy klient ma nowsza umowe
function renderEnding(list) {
  const el = document.getElementById("cl-ending");
  const ids = new Set(data.clients.filter((c) => currentApp() === "all" || c.app === currentApp()).map((c) => c.id));
  const mine = list.filter((c) => ids.has(c.client_id));
  el.hidden = !mine.length;
  el.innerHTML = `
    <h2>${mine.length === 1 ? "Ta umowa się kończy" : "Te umowy się kończą"}. Zadzwoń, zanim klient zapomni.</h2>
    ${mine
      .map(
        (c) => `
      <div class="cl-ending-row${c.urgent ? " is-urgent" : ""}">
        <a class="cl-ending-name" href="/klient.html?id=${c.client_id}">${escapeHtml(c.name)}<span>${c.label}, ${clDate(c.ends_on)}${c.monthly ? ` · ${clZl(c.monthly)} / mies.` : ""}</span></a>
        ${c.phone ? `<a class="btn" href="tel:${escapeHtml(c.phone.replace(/[^\d+]/g, ""))}">${escapeHtml(c.phone)}</a>` : ""}
        <button type="button" class="btn" data-ask="${escapeHtml(`Umowa z firmą ${c.name} ${c.label}. Jak zagadać o przedłużenie?`)}">Jak zagadać?</button>
      </div>`
      )
      .join("")}`;
}
document.getElementById("cl-ending").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-ask]");
  if (btn) document.dispatchEvent(new CustomEvent("claude-ask", { detail: btn.dataset.ask })); // assistant.js
});

function renderCandidates() {
  if (!candidates.length || !["all", "coldcall"].includes(currentApp())) {
    candidatesEl.hidden = true;
    candidatesEl.innerHTML = "";
    return;
  }
  candidatesEl.hidden = false;
  candidatesEl.innerHTML = `
    <div class="cl-candidates-title">Dopięte bez karty klienta (${candidates.length})</div>
    <div class="cl-candidates-list">
      ${candidates
        .map(
          (l) => `
        <div class="cl-candidate">
          <span class="cl-candidate-name">${escapeHtml(l.company_name)}<span class="cl-muted"> · ${escapeHtml(l.niche_name)}</span></span>
          <button type="button" class="btn prices-btn" data-add-lead="${l.id}">Dodaj</button>
        </div>`
        )
        .join("")}
    </div>`;
}

function renderList(all) {
  const app = currentApp();
  const clients = all.filter((c) => app === "all" || c.app === app);
  if (!clients.length) {
    listEl.innerHTML = `<div class="empty-state">${
      app === "all" ? "Brak klientów. Dodaj pierwszego albo przepisz dopiętego leada powyżej." : `Nie ma jeszcze klientów z „${escapeHtml(appLabel(app))}”.`
    }</div>`;
    return;
  }
  listEl.innerHTML = clients
    .map((c) => {
      const k = c.contract;
      const sub = [c.city, c.niche].filter(Boolean).map(escapeHtml).join(" · ");
      const contract = k
        ? `<span class="cl-row-contract">Umowa ${escapeHtml(k.number)} ${clStatusChip(meta?.contractStatusOptions, k.status)}${
            k.covered_by ? `<span class="cl-row-cover">w umowie: ${escapeHtml(k.covered_by.name)}</span>` : ""
          }</span>`
        : `<span class="cl-row-contract cl-muted">—</span>`;
      const end = k && k.ends_on ? `<span class="cl-row-end">do ${clDate(k.ends_on)}</span>` : `<span class="cl-row-end"></span>`;
      return `
      <a class="cl-row" href="/klient.html?id=${c.id}">
        <span class="cl-row-main">
          <span class="cl-row-name">${escapeHtml(c.name)}</span>
          <span class="cl-row-sub">${app === "all" ? appChip(c.app) : ""}${sub}</span>
        </span>
        ${contract}
        ${end}
        <span class="cl-row-badge">${clCountdownHtml(c.countdown)}</span>
      </a>`;
    })
    .join("");
}

function renderView() {
  renderSummary(data);
  renderEnding(data.ending);
  renderCandidates();
  renderList(data.clients);
}
document.addEventListener("appchange", () => data && renderView());

async function load() {
  try {
    const [m, d] = await Promise.all([meta ? Promise.resolve(meta) : api.get("/api/meta"), api.get("/api/clients")]);
    meta = m;
    data = d;
    // dopiete leady bez karty to z definicji Cold Call
    candidates = d.candidates;
    renderView();
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
  }
}

candidatesEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-add-lead]");
  if (!btn) return;
  const lead = candidates.find((l) => l.id === Number(btn.dataset.addLead));
  if (lead) openClientModal({ lead, nicheName: lead.niche_name, onSaved: load });
});

document.querySelector(".app-switch").append(document.getElementById("client-new"));
document.getElementById("client-new").addEventListener("click", () => openClientModal({ onSaved: load }));


load();
