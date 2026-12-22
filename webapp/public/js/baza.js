// Baza: samouczek, strony klientow (portfolio), pomysly i dokumenty z repo (GET /api/baza).
// Zakladka i otwarty dokument siedza w adresie (?tab= / ?dok=), wiec dziala "wstecz" i linkowanie.

const TABS = [
  ["samouczek", "Samouczek"],
  ["strony", "Strony"],
  ["pomysly", "Pomysły"],
  ["dokumenty", "Dokumenty"],
];
const SITE_STATUS = {
  live: ["Działa", "is-live"],
  temp: ["Adres tymczasowy", "is-temp"],
  demo: ["Przykład", "is-demo"],
  stop: ["Wstrzymane", "is-stop"],
};
const IDEA_STATUS = { nowy: "Nowy", robimy: "Robimy", zrobione: "Zrobione" };

const tabsEl = document.getElementById("baza-tabs");
const bodyEl = document.getElementById("baza-body");
let data = null;

const params = () => new URLSearchParams(location.search);
function currentTab() {
  const p = params();
  if (p.get("dok")) return p.get("dok") === "samouczek" ? "samouczek" : "dokumenty";
  return TABS.some(([k]) => k === p.get("tab")) ? p.get("tab") : "samouczek";
}
function go(query) {
  history.pushState(null, "", `/baza.html${query}`);
  render();
  window.scrollTo(0, 0);
}

// ---------- strony klientow ----------
// branze -> nisze; nisza spoza listy trafia do "Pozostałe"
const BRANCHES = [
  ["Uroda", ["Fryzjerzy", "Kosmetyczki"]],
  ["Zdjęcia", ["Fotografowie"]],
  ["Zwierzęta", ["Groomerzy"]],
  ["Jedzenie", ["Restauracje", "Kawiarnie"]],
  ["Zdrowie", ["Stomatolodzy"]],
  ["Sklepy i usługi", ["Sklepy", "Ogrodnicy"]],
];

function siteHtml(s) {
  const [label, cls] = SITE_STATUS[s.status];
  const name = escapeHtml(s.name);
  const about = [s.url.replace(/^https:\/\//, ""), s.note].filter(Boolean).map(escapeHtml);
  return `
    <article class="site-row ${cls}">
      <div class="site-shot">${s.img ? `<img src="${s.img}" alt="" loading="lazy" width="640" height="400">` : ""}</div>
      <div class="site-body">
        ${s.url ? `<a class="site-name site-open" href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${name}</a>` : `<span class="site-name">${name}</span>`}
        ${about.map((x) => `<span title="${x}">${x}</span>`).join("")}
      </div>
      <div class="site-side"><span class="site-status ${cls}">${label}</span>${s.panel ? `<a href="${escapeHtml(s.panel)}" target="_blank" rel="noopener">Panel</a>` : ""}</div>
    </article>`;
}

function renderSites() {
  const known = new Set(BRANCHES.flatMap(([, niches]) => niches));
  const rest = [...new Set(data.sites.map((s) => s.niche).filter((n) => !known.has(n)))];
  const live = data.sites.filter((s) => s.status === "live").length;
  const branch = ([name, niches]) => {
    const groups = niches.map((n) => [n, data.sites.filter((s) => s.niche === n)]).filter(([, sites]) => sites.length);
    if (!groups.length) return "";
    return `
      <section class="site-branch">
        <h2>${escapeHtml(name)}<span>${groups.reduce((n, [, sites]) => n + sites.length, 0)}</span></h2>
        ${groups.map(([niche, sites]) => `<h3>${escapeHtml(niche)}</h3>${sites.map(siteHtml).join("")}`).join("")}
      </section>`;
  };
  bodyEl.innerHTML = `
    <p class="baza-lead">${data.sites.length} stron, ${live} działa pod własną domeną.</p>
    <div class="site-branches">${[...BRANCHES, ["Pozostałe", rest]].map(branch).join("")}</div>`;
}

// ---------- pomysly ----------
function ideaHtml(i) {
  return `
    <article class="idea-card" data-idea="${i.id}">
      <div class="idea-head">
        <span class="idea-title">${escapeHtml(i.title)}</span>
        <select class="idea-status is-${i.status}" aria-label="Status pomysłu">
          ${Object.entries(IDEA_STATUS).map(([v, l]) => `<option value="${v}"${v === i.status ? " selected" : ""}>${l}</option>`).join("")}
        </select>
      </div>
      ${i.note ? `<div class="idea-note">${escapeHtml(i.note)}</div>` : ""}
      <div class="idea-foot"><span>${escapeHtml(i.created_by)}${i.created_by ? " · " : ""}${noteDateLabel(i.created_at).split(" · ")[0]}</span><button type="button" class="cl-linkbtn" data-idea-del>usuń</button></div>
    </article>`;
}

function renderIdeas() {
  bodyEl.innerHTML = `
    <form class="idea-form" id="idea-form">
      <input type="text" id="idea-title" placeholder="Nowy pomysł" maxlength="200" required aria-label="Nowy pomysł">
      <textarea id="idea-note" rows="2" placeholder="Szczegóły, linki (opcjonalnie)" aria-label="Szczegóły"></textarea>
      <button type="submit" class="btn primary">Zapisz pomysł</button>
    </form>
    <div class="idea-grid" id="idea-grid">${data.ideas.length ? data.ideas.map(ideaHtml).join("") : `<div class="empty-state">Jeszcze nic tu nie ma. Wpisz pierwszy pomysł powyżej.</div>`}</div>
    ${
      data.repoIdeas.length
        ? `<div class="section-title">Opisane dokładniej</div>
           <div class="idea-list">${data.repoIdeas
             .map((i) => `<details class="idea-more"><summary>${escapeHtml(i.title.replace(/\*\*|`/g, ""))}</summary><div class="md">${i.html}</div></details>`)
             .join("")}</div>`
        : ""
    }`;
}

async function saveIdeas(promise) {
  try {
    data.ideas = await promise;
    renderIdeas();
  } catch (err) {
    alert("Nie udało się zapisać: " + err.message);
  }
}

bodyEl.addEventListener("submit", (e) => {
  if (e.target.id !== "idea-form") return;
  e.preventDefault();
  saveIdeas(api.post("/api/baza/ideas", { title: document.getElementById("idea-title").value, note: document.getElementById("idea-note").value }));
});
bodyEl.addEventListener("change", (e) => {
  if (!e.target.matches(".idea-status")) return;
  saveIdeas(api.patch(`/api/baza/ideas/${e.target.closest("[data-idea]").dataset.idea}`, { status: e.target.value }));
});

// ---------- dokumenty ----------
function renderDocList() {
  const groups = [...new Set(data.docs.map((d) => d.group))];
  bodyEl.innerHTML =
    (data.docsReady ? "" : `<p class="baza-lead">Na serwerze nie ma jeszcze kopii dokumentów z repo. Pojawią się po kolejnej aktualizacji apki.</p>`) +
    groups
      .map(
        (g) => `
      <div class="section-title">${escapeHtml(g)}</div>
      <div class="link-tiles">${data.docs
        .filter((d) => d.group === g)
        .map((d) => `<a class="link-tile" href="/baza.html?dok=${d.id}"><span class="link-tile-title">${escapeHtml(d.title)}</span><span class="link-tile-about">${escapeHtml(d.about)}</span></a>`)
        .join("")}</div>`
      )
      .join("");
}

async function renderDoc(id) {
  bodyEl.innerHTML = `<div class="empty-state">Wczytuję…</div>`;
  try {
    const doc = await api.get(`/api/baza/doc/${encodeURIComponent(id)}`);
    if (id !== (params().get("dok") || "samouczek")) return; // w miedzyczasie otwarto cos innego
    bodyEl.innerHTML = `
      ${id === "samouczek" ? "" : `<a class="doc-back" href="/baza.html?tab=dokumenty">‹ Wszystkie dokumenty</a>`}
      <article class="doc-panel md">${doc.html}</article>
      <p class="doc-src">Plik w repo: ${escapeHtml(doc.src)}</p>`;
  } catch (err) {
    bodyEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

// ---------- calosc ----------
function render() {
  const tab = currentTab();
  tabsEl.innerHTML = TABS.map(
    ([k, label]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${label}</button>`
  ).join("");
  if (tab === "samouczek") return renderDoc("samouczek");
  if (tab === "strony") return renderSites();
  if (tab === "pomysly") return renderIdeas();
  return params().get("dok") ? renderDoc(params().get("dok")) : renderDocList();
}

tabsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (btn) go(`?tab=${btn.dataset.tab}`);
});
bodyEl.addEventListener("click", (e) => {
  const del = e.target.closest("[data-idea-del]");
  if (del) {
    if (confirm("Usunąć ten pomysł?")) saveIdeas(api.del(`/api/baza/ideas/${del.closest("[data-idea]").dataset.idea}`));
    return;
  }
  const a = e.target.closest('a[href^="/baza.html"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  go(new URL(a.href).search);
});
window.addEventListener("popstate", () => data && render());

(async () => {
  pingOnlinePresence();
  try {
    data = await api.get("/api/baza");
    render();
  } catch (err) {
    bodyEl.innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
  }
})();
