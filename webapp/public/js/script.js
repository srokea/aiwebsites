const params = new URLSearchParams(location.search);
const leadId = params.get("leadId");
if (!leadId) location.href = "/coldcall.html";

const SPEAKER_LABEL = { you: "Ty", them: "Oni", info: "Info" };

function renderBlocks(blocks) {
  return (blocks || []).map(renderBlock).join("");
}

function renderBlock(b) {
  switch (b.type) {
    case "text": {
      // _src (indeks bloku w pliku zrodlowym) przychodzi tylko w trybie edycji - patrz /api/scripts/lead/:id?edit=1
      const src = b._src != null ? ` data-src="${b._src}"` : "";
      return `<div class="script-block ${b.speaker}"${src}><div class="speaker ${b.speaker}">${SPEAKER_LABEL[b.speaker] || ""}</div><div class="script-text">${b.html}</div></div>`;
    }
    case "note":
      return `<div class="note">${b.html}</div>`;
    case "dropWarning":
      return `<div class="drop-warning">${b.html}</div>`;
    case "divider":
      return `<div class="divider"></div>`;
    case "flowArrow":
      return `<div class="flow-arrow">&darr;</div>`;
    case "hookTag":
      return `<span class="hook-tag ${b.variant}">${escapeHtml(b.label)}</span>`;
    case "branch":
      return `
        <div class="branch ${b.open ? "open" : ""}">
          <div class="branch-header" role="button" tabindex="0" aria-expanded="${Boolean(b.open)}">
            <div class="branch-dot ${b.dot}"></div>
            <div class="branch-title">${escapeHtml(b.title)}</div>
            <div class="branch-arrow">&#9656;</div>
          </div>
          <div class="branch-content">${renderBlocks(b.content)}</div>
        </div>
      `;
    default:
      return "";
  }
}

function renderSection(section) {
  return `
    <div class="section">
      <span class="phase-label ${section.phaseClass}">Faza ${section.phase}</span>
      <h2>${escapeHtml(section.title)}</h2>
      ${renderBlocks(section.content)}
    </div>
  `;
}

// ---------- tryb edycji ----------
// Edytujemy SZABLON z pliku (surowa tresc z tokenami), nie wyrenderowany tekst tego leada -
// dzieki temu do pliku nie ma jak trafic nazwa konkretnej firmy w miejsce {firma}.
let editMode = false;
let scriptFile = null;
let sourceBlocks = []; // indeks w pliku -> { index, raw }
let openEditor = null;

async function loadSourceBlocks() {
  const { blocks } = await api.get(`/api/scripts/source/${encodeURIComponent(scriptFile)}`);
  sourceBlocks = blocks;
}

function closeEditor({ restore = true } = {}) {
  if (!openEditor) return;
  const { block, originalHtml } = openEditor;
  openEditor = null;
  editedChip = null;
  if (restore) block.querySelector(".script-text").innerHTML = originalHtml;
  block.classList.remove("editing");
}

function openBlockEditor(block) {
  if (openEditor && openEditor.block === block) return;
  closeEditor();

  const index = Number(block.dataset.src);
  const source = sourceBlocks[index];
  if (!source || source.raw === null) {
    alert("Ten fragment ma dynamiczną treść (kod) — trzeba go zmienić bezpośrednio w pliku.");
    return;
  }

  const textEl = block.querySelector(".script-text");
  const originalHtml = textEl.innerHTML;
  openEditor = { block, originalHtml, index };
  block.classList.add("editing");

  textEl.innerHTML = `
    <div class="block-tools" role="toolbar" aria-label="Wstaw do tekstu">
      ${INSERTS.map(([raw, label]) => `<button type="button" class="tok-btn" data-raw="${raw}">${label}</button>`).join("")}
      <button type="button" class="tok-btn tok-btn-forms" aria-expanded="false">Pan/Pani ▾</button>
    </div>
    <div class="block-forms" hidden>
      ${GENDER_FORMS.map(([m, k]) => `<button type="button" class="tok-btn" data-raw="{${m}|${k}}">${m}/${k}</button>`).join("")}
      <span class="block-forms-own"><input type="text" class="form-m" placeholder="do pana: zainteresowany" aria-label="Forma do pana"><input type="text" class="form-k" placeholder="do pani: zainteresowana" aria-label="Forma do pani"><button type="button" class="btn form-own-add">Wstaw</button></span>
    </div>
    <div class="block-editor" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true">${rawToChips(source.raw)}</div>
    <div class="block-preview"></div>
    <div class="block-editor-actions">
      <span class="block-editor-hint">Niebieskie wstawia się samo u każdej firmy · Enter zapisuje · Esc anuluje</span>
      <button type="button" class="btn block-cancel">Anuluj</button>
      <button type="button" class="btn primary block-save">Zapisz</button>
    </div>
  `;
  const ed = textEl.querySelector(".block-editor");
  ed.focus();
  const range = document.createRange();
  range.selectNodeContents(ed);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  updatePreview();
}

// ---------- wstawki w edytorze ----------
// W pliku siedzi {miasto} albo {Pana|Pani}, a w edytorze widac niebieski klocek, ktory wstawia sie
// guzikiem i kasuje jednym Backspace'em.
const INSERTS = [
  ["{firma}", "Firma"], ["{miasto}", "Miasto"], ["{z okolic miasta}", "z okolic miasta"], ["{z miasta}", "z miasta"], ["{w mieście}", "w mieście"],
  ["{profil}", "profil"], ["{na platformie}", "na Instagramie / Facebooku"], ["{platforma}", "Instagram / Facebook"], ["{inne platformy}", "pozostałe profile"],
];
const GENDER_FORMS = [["Pan", "Pani"], ["Pana", "Pani"], ["Panu", "Pani"], ["Pana", "Panią"], ["miałby Pan", "miałaby Pani"], ["chciałby Pan", "chciałaby Pani"], ["byłby Pan", "byłaby Pani"], ["właścicielem", "właścicielką"]];
const TOKEN = /\{[^{}]+\}/g;
let editedChip = null; // klocek Pan/Pani, ktory wlasnie zmieniamy (null = wstawiamy nowy)

const chipHtml = (raw) => {
  const label = raw.includes("|") ? raw.slice(1, -1).replace("|", "/") : INSERTS.find(([r]) => r === raw)?.[1] || raw.slice(1, -1);
  return `<span class="tok" contenteditable="false" data-raw="${escapeHtml(raw)}">${escapeHtml(label)}</span>`;
};
const rawToChips = (raw) => raw.replace(TOKEN, chipHtml);

function chipsToRaw(node) {
  return [...node.childNodes]
    .map((n) => {
      if (n.nodeType === Node.TEXT_NODE) return escapeText(n.data);
      if (n.nodeType !== Node.ELEMENT_NODE) return "";
      if (n.classList.contains("tok")) return n.dataset.raw;
      if (n.tagName === "BR") return "<br>";
      return n.tagName === "EM" ? `<em>${chipsToRaw(n)}</em>` : chipsToRaw(n);
    })
    .join("");
}
const escapeText = (s) => s.replace(/[\u200B{}]/g, "").replace(/\u00a0/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const editorRaw = () => chipsToRaw(openEditor.block.querySelector(".block-editor")).replace(/(<br>|\s)+$/, "");

function updatePreview() {
  const { gender } = talk.person;
  const html = editorRaw().replace(TOKEN, (raw) => {
    const [m, k] = raw.slice(1, -1).split("|");
    return k ? `<em>${gender === "m" ? m : gender === "k" ? k : `${m}/${k}`}</em>` : talk.tokens[raw] ?? raw;
  });
  openEditor.block.querySelector(".block-preview").innerHTML = `<b>U tej firmy:</b> ${html}`;
}

function insertChip(raw) {
  const ed = openEditor.block.querySelector(".block-editor");
  const holder = document.createElement("div");
  holder.innerHTML = chipHtml(raw);
  const chip = holder.firstChild;
  if (editedChip) {
    editedChip.replaceWith(chip);
    toggleForms(false);
  } else {
    const sel = getSelection();
    let range = sel.rangeCount && ed.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
    }
    range.deleteContents();
    const after = document.createTextNode("\u200B"); // miejsce na kursor za klockiem
    range.insertNode(after);
    range.insertNode(chip);
    ed.focus();
    sel.collapse(after, 1);
  }
  updatePreview();
}

function toggleForms(open, chip = null) {
  const { block } = openEditor;
  editedChip?.classList.remove("active");
  editedChip = open ? chip : null;
  editedChip?.classList.add("active");
  block.querySelector(".block-forms").hidden = !open;
  block.querySelector(".tok-btn-forms").setAttribute("aria-expanded", String(open));
  const [m = "", k = ""] = chip ? chip.dataset.raw.slice(1, -1).split("|") : [];
  block.querySelector(".form-m").value = m;
  block.querySelector(".form-k").value = k;
  block.querySelector(".form-own-add").textContent = chip ? "Zmień" : "Wstaw";
}

function onEditorClick(e) {
  if (e.target.closest(".tok-btn-forms")) return toggleForms(openEditor.block.querySelector(".block-forms").hidden);
  if (e.target.closest(".form-own-add")) {
    const [m, k] = ["m", "k"].map((x) => openEditor.block.querySelector(`.form-${x}`).value.replace(/[{}|<>]/g, "").trim());
    return m && k ? insertChip(`{${m}|${k}}`) : openEditor.block.querySelector(m ? ".form-k" : ".form-m").focus();
  }
  const btn = e.target.closest(".tok-btn[data-raw]");
  if (btn) return insertChip(btn.dataset.raw);
  const chip = e.target.closest(".tok");
  if (chip?.dataset.raw.includes("|")) toggleForms(true, chip);
}

async function saveBlockEdit() {
  if (!openEditor) return;
  const { block, index } = openEditor;
  const raw = editorRaw();
  const btn = block.querySelector(".block-save");
  btn.disabled = true;
  btn.textContent = "Zapisuję…";
  try {
    const { blocks } = await api.patch(`/api/scripts/source/${encodeURIComponent(scriptFile)}/${index}`, { raw });
    sourceBlocks = blocks;
    closeEditor({ restore: false });
    // przeladowanie z serwera - tresc wraca juz z podstawionymi wartosciami tego leada
    await render();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Zapisz";
    alert(err.message);
  }
}

async function setEditMode(on) {
  editMode = on;
  const toggle = document.getElementById("edit-toggle");
  toggle.classList.toggle("active", on);
  toggle.setAttribute("aria-pressed", String(on));
  toggle.title = on ? "Wyłącz edycję treści" : "Włącz edycję treści";
  document.getElementById("edit-banner").classList.toggle("hidden", !on);
  document.body.classList.toggle("edit-mode", on);
  closeEditor();

  if (on && !sourceBlocks.length) await loadSourceBlocks();
  await render();
}

document.getElementById("edit-toggle").addEventListener("click", () => setEditMode(!editMode));

document.getElementById("script-body").addEventListener("click", (e) => {
  if (e.target.closest(".block-save")) return saveBlockEdit();
  if (e.target.closest(".block-cancel")) return closeEditor();
  if (e.target.closest(".block-editor, .block-tools, .block-forms")) return onEditorClick(e);
  if (e.target.closest(".block-editor-actions, .block-preview")) return;
  const word = !editMode && e.target.closest("em[data-t]");
  if (word) return word.dataset.t === "gender" ? nextGender() : nextPlatform();

  const block = editMode && e.target.closest(".script-block[data-src]");
  if (block) {
    e.stopPropagation();
    openBlockEditor(block);
  }
});

// klik w guzik nie moze zabrac kursora z tekstu, bo nie byloby wiadomo, gdzie wstawic
document.getElementById("script-body").addEventListener("mousedown", (e) => {
  if (e.target.closest(".tok-btn")) e.preventDefault();
});
document.getElementById("script-body").addEventListener("input", (e) => {
  if (e.target.classList.contains("block-editor")) updatePreview();
});
document.getElementById("script-body").addEventListener("paste", (e) => {
  if (!e.target.closest(".block-editor")) return;
  e.preventDefault();
  document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s+/g, " "));
});
document.getElementById("script-body").addEventListener("keydown", (e) => {
  if (!openEditor || !e.target.closest(".block-editor, .block-forms-own input")) return;
  if (e.key === "Escape") return closeEditor();
  if (e.key !== "Enter" || e.isComposing) return;
  if (e.target.matches("input")) {
    e.preventDefault();
    openEditor.block.querySelector(".form-own-add").click();
  } else if (!e.shiftKey) {
    e.preventDefault();
    saveBlockEdit();
  }
});

// ---------- z kim rozmawiasz i o ktorym profilu mowisz ----------
// Pani/Pan zapisuje sie przy firmie (dla obu z Was), wybrany profil pamieta ta przegladarka.
let talk = { person: { gender: "" }, platforms: [], platform: "", tokens: {} };
const hookKey = `profil-w-rozmowie:${leadId}`;

function renderTalkBar(meta) {
  const { person, platforms, platform } = talk;
  const why = person.manual ? "wybrane ręcznie" : person.gender ? `z nazwy lub profilu: ${person.name}` : person.name ? `w nazwie jest ${person.name}, ale to nic pewnego` : "nie wiadomo, kto odbierze";
  const genders = [["k", "Pani"], ["m", "Pan"], ["?", "Nie wiem"]];
  document.getElementById("talk-bar").innerHTML = `
    <div class="talk-group" role="group" aria-label="Z kim rozmawiasz">
      <span class="talk-label">Rozmawiasz z</span>
      ${genders.map(([v, l]) => `<button type="button" class="talk-btn" data-gender="${v}" aria-pressed="${(person.gender || "?") === v}">${l}</button>`).join("")}
      <span class="talk-why">${escapeHtml(why)}</span>
    </div>
    ${platforms.length ? `<div class="talk-group" role="group" aria-label="O którym profilu mówisz">
      <span class="talk-label">Mówisz o profilu</span>
      ${platforms.map((t) => `<button type="button" class="talk-btn" data-platform="${t}" aria-pressed="${t === platform}">${platformBadge(meta.platformMeta[t], t)} ${escapeHtml(meta.platformMeta[t].name)}</button>`).join("")}
    </div>` : ""}`;
}

async function setGender(gender) {
  try {
    await api.patch(`/api/leads/${leadId}`, { gender });
    await render();
  } catch (err) {
    alert(err.message);
  }
}
const nextGender = () => setGender({ k: "m", m: "?" }[talk.person.gender] || "k");

function setPlatform(tag) {
  localStorage.setItem(hookKey, tag);
  return render();
}
function nextPlatform() {
  const { platforms, platform } = talk;
  if (platforms.length > 1) setPlatform(platforms[(platforms.indexOf(platform) + 1) % platforms.length]);
}

document.getElementById("talk-bar").addEventListener("click", (e) => {
  const btn = e.target.closest(".talk-btn");
  if (!btn) return;
  if (btn.dataset.gender) setGender(btn.dataset.gender);
  else setPlatform(btn.dataset.platform);
});

// "Najlepsza pora na telefon": jedno zdanie pod numerem, a po kliknieciu mapa dzien x godzina.
// Liczy serwer (server/bestTime.js); blad tu nie moze psuc rozmowy.
async function renderBestTime() {
  const el = document.getElementById("best-time");
  try {
    const bt = await api.get(`/api/leads/${leadId}/best-time`);
    const firm = bt.lead_pickups.length ? `<p class="best-time-firm">Ta firma odbierała: <b>${escapeHtml(bt.lead_pickups.join(", "))}</b></p>` : "";
    if (!bt.window) {
      el.innerHTML = `${firm}<p>Najlepszą porę na telefon pokażę po ${bt.need} telefonach o podobnej godzinie. Na razie jest ${bt.most}.</p>`;
      return;
    }
    const w = bt.window;
    const days = w.dayFrom === w.dayTo ? bt.days[w.dayFrom] : `${bt.days[w.dayFrom]}–${bt.days[w.dayTo]}`;
    const now = new Date();
    const today = (now.getDay() + 6) % 7;
    // weekend pokazujemy tylko wtedy, gdy ktos w weekend dzwonil
    const shown = bt.days.map((_, d) => d).filter((d) => d < 5 || bt.cells[d].some((c) => c.n));
    const cell = (d, b, bi) => {
      const c = bt.cells[d][bi];
      const isNow = d === today && now.getHours() >= b.from && now.getHours() < b.to;
      const best = d >= w.dayFrom && d <= w.dayTo && b.from === w.bandFrom;
      const pct = c.n ? Math.round(c.rate * 100) : 0;
      const title = `${bt.days[d]} ${b.from}–${b.to}: ${c.n ? `odebrało ${c.x} z ${c.n}` : "nikt jeszcze nie dzwonił"}${isNow ? " (teraz)" : ""}`;
      return `<td class="${[c.n ? "" : "is-empty", best ? "is-best" : "", isNow ? "is-now" : ""].join(" ").trim()}" title="${title}" style="--p:${pct}%">${c.n ? `<b>${pct}%</b><small>${c.x} z ${c.n}</small>` : "<small>–</small>"}</td>`;
    };
    el.innerHTML = `
      <details class="best-time-map">
        <summary>Najlepiej dzwonić <b>${days}, ${w.bandFrom}–${w.bandTo}</b> <span>odbiera ${w.rate}%</span></summary>
        <div class="best-time-card">
          <table>
            <thead><tr><td></td>${shown.map((d) => `<th scope="col" class="${d === today ? "is-today" : ""}">${bt.days[d]}</th>`).join("")}</tr></thead>
            <tbody>${bt.bands.map((b, bi) => `<tr><th scope="row">${b.from}–${b.to}</th>${shown.map((d) => cell(d, b, bi)).join("")}</tr>`).join("")}</tbody>
          </table>
          <p>${bt.scope === "all" ? "Wszystkie branże razem, bo w tej jest jeszcze za mało telefonów." : "Tylko ta branża."} Im jaśniej, tym częściej odbierają. Ramka to najlepsza pora, kropka to teraz.</p>
        </div>
      </details>${firm}`;
  } catch {
    el.innerHTML = "";
  }
}

async function render() {
  // meta osobno (rownolegle) - potrzebne tylko do ikonek platform w naglowku ponizej
  // (kolory/etykiety z platformMeta), niezaleznie od panelMeta ktore doladowuje loadLeadPanel()
  closeEditor(); // tresc zaraz sie przerysuje
  const query = new URLSearchParams({ platform: localStorage.getItem(hookKey) || "", ...(editMode ? { edit: "1" } : {}) });
  const [{ lead, niche, script, scriptFile: file, ...info }, meta, me] = await Promise.all([
    api.get(`/api/scripts/lead/${leadId}?${query}`),
    api.get("/api/meta"),
    api.get("/api/auth/me"),
  ]);
  scriptFile = file;
  talk = info;
  renderTalkBar(meta);
  document.getElementById("edit-file").textContent = `${file}.js`;

  // #10 - guzik powrotu jest teraz ikonka-w-kwadraciku (jak ⚙️), wiec pelna nazwa niszy
  // ląduje w title (tooltip), a nie jako widoczny tekst obok strzalki
  loadQueue(niche.slug);
  const status = queue.list.startsWith("_status-") && queue.list.slice(8); // lista zbiorcza, nie nisza
  document.getElementById("back-link").href = status ? `/niche.html?status=${encodeURIComponent(status)}` : `/niche.html?slug=${encodeURIComponent(niche.slug)}`;
  document.getElementById("back-link").title = status ? "Powrót do listy" : `Powrót do ${niche.name}`;

  document.title = `${lead.company_name} — schemat rozmowy`;

  const activeTags = meta.platformTags.filter((t) => lead[`tag_${t}`]);
  const links = profileLinks(lead);
  const tagHtml = (t) =>
    links[t]
      ? `<a href="${escapeHtml(links[t])}" target="_blank" rel="noopener" title="Otwórz profil: ${escapeHtml(meta.platformMeta[t].name)}">${platformBadge(meta.platformMeta[t], t)}</a>`
      : platformBadge(meta.platformMeta[t], t);
  const phoneHref = telHref(lead.phone);
  document.getElementById("queue-pos").textContent = queue.index >= 0 ? `${queue.index + 1} z ${queue.ids.length}` : "";
  document.getElementById("call-head").innerHTML = `
    <h1><a href="${escapeHtml(companyGoogleSearchHref(lead))}" target="_blank" rel="noopener" title="Szukaj w Google">${escapeHtml(lead.company_name)}</a></h1>
    <p>${escapeHtml(lead.city || "")}${activeTags.length ? `<span class="call-head-tags">${activeTags.map(tagHtml).join("")}</span>` : ""}</p>
    ${
      phoneHref
        ? `<a class="call-head-phone" href="tel:${escapeHtml(phoneHref)}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>${escapeHtml(formatPhone(lead.phone))}</a>`
        : `<p>${escapeHtml(lead.phone || "Brak numeru")}</p>`
    }
  `;

  renderBestTime();

  let body = script.sections.map(renderSection).join("");
  if (script.differences && script.differences.length) {
    body += `
      <div class="section">
        <h2>Różnice względem innych nisz</h2>
        <div class="differences">
          ${script.differences.map((d) => `<div class="diff-card"><h4>${escapeHtml(d.title)}</h4><p>${d.html}</p></div>`).join("")}
        </div>
      </div>
    `;
  }
  // zmiana Pan/Pani albo profilu w trakcie rozmowy nie moze zwinac tego, co masz otwarte
  const bodyEl = document.getElementById("script-body");
  const opened = [...bodyEl.querySelectorAll(".branch")].map((b) => b.classList.contains("open"));
  bodyEl.innerHTML = editMode ? body : fillKnown(body, lead, me.user.display_name);
  const branches = [...bodyEl.querySelectorAll(".branch")];
  if (branches.length === opened.length) {
    branches.forEach((b, i) => {
      b.classList.toggle("open", opened[i]);
      b.querySelector(".branch-header").setAttribute("aria-expanded", String(opened[i]));
    });
  }
}

// To, co i tak wiadomo, wstawiamy od razu: imie dzwoniacego oraz dzien i godzine umowionego Meeta.
// W trybie edycji zostaja surowe [nawiasy], zeby nie trafily do pliku jako tekst.
function fillKnown(html, lead, name) {
  const term = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lead.google_term) ? new Date(lead.google_term) : null;
  let out = html;
  if (name) out = out.replaceAll("[Twoje imię]", escapeHtml(name));
  if (term) {
    out = out
      .replaceAll("[data]", term.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" }))
      .replaceAll("[godzina]", term.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }));
  }
  return out;
}

// rozwijanie galezi - w trybie edycji klik w naglowek nie moze zwijac galezi pod palcem,
// gdy celem bylo wejscie w tresc w srodku
document.getElementById("script-body").addEventListener("click", (e) => {
  const header = e.target.closest(".branch-header");
  if (!header) return;
  header.setAttribute("aria-expanded", String(header.parentElement.classList.toggle("open")));
});
document.getElementById("script-body").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.classList.contains("branch-header")) {
    e.preventDefault();
    e.target.click();
  }
});

// ---------- panel boczny: szybkie akcje na leadzie, bez opuszczania scheme rozmowy ----------
// Te same pola co w tabeli niszy (fieldCsel/closeAllPopovers z api.js - wspolne z niche.js) -
// zapis idzie przez ten sam PATCH /api/leads/:id, wiec zmiany tu widac tez od razu w niszy.
let panelMeta = null;
let panelLead = null;
let callerSuggested = false;

// "Czas do decyzji" - zabawowy stoper: ile czasu minelo na tej podstronie do PIERWSZEJ zmiany
// "Zainteresowany" w tej wizycie. Zamraza sie raz - kolejne zmiany juz nie licza czasu od nowa.
// Reczny reset (guzik ↺ przy zegarze) startuje od zera od nowa.
let panelTimerStart = Date.now();
let panelTimerFrozenAt = null;
let panelTimerInterval = null;

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function renderPanelTimer() {
  const el = document.getElementById("panel-timer");
  if (!el) return;
  el.textContent = formatElapsed((panelTimerFrozenAt ?? Date.now()) - panelTimerStart);
  el.classList.toggle("frozen", panelTimerFrozenAt != null);
}

function freezeTimerOnce() {
  if (panelTimerFrozenAt != null) return;
  panelTimerFrozenAt = Date.now();
  renderPanelTimer();
  clearInterval(panelTimerInterval);
}

async function resetPanelTimer() {
  panelTimerStart = Date.now();
  panelTimerFrozenAt = null;
  renderPanelTimer();
  clearInterval(panelTimerInterval);
  panelTimerInterval = setInterval(renderPanelTimer, 1000);
  try {
    const saved = await api.patch(`/api/leads/${leadId}`, { decision_seconds: null });
    panelLead = callerSuggested ? { ...saved, caller: panelLead.caller } : saved;
  } catch {
    // reset lokalny i tak sie udal - brak zapisu na serwerze nie blokuje pracy dalej
  }
}

// edycja notatki wprost w panelu (bez modala) - te same endpointy co corkboard w niche.js
let editingPanelNoteId = null;

function panelNoteHtml(n) {
  if (n.id === editingPanelNoteId) {
    return `
      <div class="panel-note panel-note-editing">
        <textarea class="panel-note-edit-input" data-note-id="${n.id}">${escapeHtml(n.content)}</textarea>
        <div class="panel-note-edit-actions">
          <button type="button" class="panel-note-edit-cancel">Anuluj</button>
          <button type="button" class="panel-note-edit-save" data-note-id="${n.id}">Zapisz</button>
        </div>
      </div>`;
  }
  const editedLbl = n.updated_at ? ` · edytowano ${noteDateLabel(n.updated_at)}` : "";
  return `
    <div class="panel-note">
      <button type="button" class="panel-note-edit-btn" data-note-id="${n.id}" title="Edytuj notatkę">✎</button>
      <button type="button" class="panel-note-delete-btn" data-note-id="${n.id}" title="Usuń notatkę">✕</button>
      <div class="panel-note-content">${escapeHtml(n.content)}</div>
      <div class="panel-note-date">${noteDateLabel(n.created_at)}${editedLbl}</div>
    </div>`;
}

function panelNotesHtml() {
  const notes = panelLead.notes_list || [];
  if (!notes.length) return `<div class="panel-note-empty">Brak notatek</div>`;
  return notes.map(panelNoteHtml).join("");
}

async function savePanelNoteEdit(noteId) {
  const textarea = document.querySelector(".panel-note-edit-input");
  const content = textarea ? textarea.value.trim() : "";
  if (!content) return;
  try {
    panelLead.notes_list = await api.patch(`/api/leads/${leadId}/notes/${noteId}`, { content });
    editingPanelNoteId = null;
    renderLeadPanel();
  } catch (err) {
    alert("Błąd zapisu notatki: " + err.message);
  }
}

async function deletePanelNote(noteId) {
  if (!confirm("Usunąć tę notatkę?")) return;
  try {
    panelLead.notes_list = await api.del(`/api/leads/${leadId}/notes/${noteId}`);
    renderLeadPanel();
  } catch (err) {
    alert("Błąd usuwania notatki: " + err.message);
  }
}

function renderLeadPanel() {
  const panel = document.getElementById("lead-panel");
  if (!panel || !panelLead || !panelMeta) return;

  // Panel rysuje sie od nowa po kazdym zapisie - to, co ktos wlasnie pisze w notatce, musi to przezyc
  // (w trakcie rozmowy pisze sie i klika status naraz).
  const draft = document.getElementById("panel-note-input");
  const draftText = draft ? draft.value : "";
  const draftFocused = draft && document.activeElement === draft;
  const editDraft = document.querySelector(".panel-note-edit-input");
  const editText = editDraft && Number(editDraft.dataset.noteId) === editingPanelNoteId ? editDraft.value : null;

  const callerOptions = panelMeta.callers.map((c) => ({ value: c, label: c, color: panelMeta.callerColors[c] || "#888" }));

  panel.innerHTML = `
    <div class="lead-panel-timer-row">
      <div class="lead-panel-timer" id="panel-timer" title="Czas od otwarcia strony do pierwszej decyzji o zainteresowaniu">00:00</div>
      <button type="button" class="panel-timer-reset" id="panel-timer-reset" title="Zresetuj czas">↺</button>
    </div>

    <div class="lead-panel-field">
      <label>Zainteresowany</label>
      ${fieldCsel("interested", panelMeta.interestedOptions, panelLead.interested)}
    </div>

    <div class="lead-panel-field">
      <label>Kto dzwoni</label>
      ${fieldCsel("caller", callerOptions, panelLead.caller, "—")}
    </div>

    <div class="lead-panel-field-row">
      <div class="lead-panel-field">
        <label>Jakość</label>
        ${fieldCsel("quality", panelMeta.qualityOptions, panelLead.quality, "—")}
      </div>
    </div>

    <div class="lead-panel-field-row">
      <div class="lead-panel-field">
        <label>Odebrał?</label>
        <div class="answered-toggle">
          <button type="button" class="answered-btn yes ${panelLead.answered === "Tak" ? "active" : ""}" data-answered-value="Tak" title="Odebrał">✓</button>
          <button type="button" class="answered-btn no ${panelLead.answered === "Nie" ? "active" : ""}" data-answered-value="Nie" title="Nie odebrał">✕</button>
        </div>
      </div>
      <div class="lead-panel-field">
        <label>Social</label>
        <div class="tags-popover">
          <div class="tags-trigger">${tagsTriggerContent(panelLead, panelMeta)}</div>
          <div class="tags-menu">${tagsMenuContent(panelLead, panelMeta)}</div>
        </div>
      </div>
    </div>

    <div class="lead-panel-field">
      <label>Kiedy oddzwonić</label>
      <button type="button" class="term-btn ${panelLead.callback_when ? "set" : ""}" id="panel-callback-btn" data-callback-open>${escapeHtml(callbackLabel(panelLead.callback_when))}</button>
    </div>

    <div class="lead-panel-field">
      <label>Termin Google Meet</label>
      <button type="button" class="term-btn ${panelLead.google_term ? "set" : ""}" id="panel-term-btn" data-term-open>${escapeHtml(termLabel(panelLead.google_term))}</button>
    </div>

    <div class="lead-panel-field">
      <label>Notatki</label>
      <div class="lead-panel-notes">${panelNotesHtml()}</div>
      <form id="panel-note-form">
        <textarea id="panel-note-input" placeholder="Nowa notatka... (Enter = przypnij)" rows="2"></textarea>
      </form>
    </div>
  `;
  renderPanelTimer();

  const input = document.getElementById("panel-note-input");
  input.value = draftText;
  if (draftFocused) {
    input.focus();
    input.setSelectionRange(draftText.length, draftText.length);
  }

  if (editingPanelNoteId != null) {
    const textarea = document.querySelector(".panel-note-edit-input");
    if (textarea) {
      if (editText != null) textarea.value = editText;
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }
}

const savePanelField = (field, value) => savePanel({ [field]: value });

async function savePanel(changes) {
  try {
    const body = { ...changes };
    // "Kto dzwoni" podpowiada Ciebie, ale zapisuje sie dopiero z pierwsza prawdziwa zmiana -
    // samo zajrzenie do schematu nie przypisuje juz leada
    if (!("caller" in body) && callerSuggested) body.caller = panelLead.caller;
    // pierwsza zmiana Zainteresowany w tej wizycie - zamrazamy I ZAPISUJEMY czas na leadzie
    // (w tym samym requescie), zeby przetrwal odswiezenie/kolejna wizyte na tej podstronie
    if ("interested" in body && panelTimerFrozenAt == null) {
      body.decision_seconds = Math.round((Date.now() - panelTimerStart) / 1000);
    }
    panelLead = await api.patch(`/api/leads/${leadId}`, body);
    callerSuggested = false;
    if ("answered" in body) answeredHere = true;
    if ("interested" in body) freezeTimerOnce();
    renderLeadPanel();
    closeAllPopovers();
    return true;
  } catch (err) {
    alert("Błąd zapisu: " + err.message);
    return false;
  }
}

async function saveTerm(changes) {
  if (!(await savePanel(changes))) return;
  await loadMeets();
  if (typeof calSyncAfterTermChange === "function") calSyncAfterTermChange(panelLead.id, changes.google_term);
}

// nasluchy dopiete raz na staly kontener #lead-panel (przetrwaja kazdy renderLeadPanel, bo
// tylko innerHTML sie podmienia, nie sam element) - ten sam wzorzec co tbody w niche.js
document.getElementById("lead-panel").addEventListener("click", (e) => {
  // #12 - ten sam kalendarzyk co w tabeli niszy: na czerwono dni i godziny, w ktorych ta
  // osoba ma juz Meeta. Tu jest szczegolnie wazny, bo termin umawia sie w trakcie rozmowy.
  const termBtn = e.target.closest("[data-term-open]");
  if (termBtn) {
    openTermPicker({
      anchor: termBtn,
      value: panelLead.google_term,
      caller: panelLead.caller || (currentUser && currentUser.display_name) || "",
      leadId: panelLead.id,
      onPick: (value) => saveTerm({ google_term: value }),
    });
    return;
  }

  // #4 - "Kiedy oddzwonić": ten sam kalendarzyk co Termin Google Meet, tylko bez godzin
  const callbackBtn = e.target.closest("[data-callback-open]");
  if (callbackBtn) {
    openCallbackPicker({
      anchor: callbackBtn,
      value: panelLead.callback_when,
      onPick: (value) => savePanelField("callback_when", value),
    });
    return;
  }

  const trigger = e.target.closest(".csel-trigger, .tags-trigger");
  if (trigger) {
    const box = trigger.closest(".csel, .tags-popover");
    const wasOpen = box.classList.contains("open");
    closeAllPopovers();
    if (!wasOpen) box.classList.add("open");
    return;
  }

  const option = e.target.closest(".csel-option");
  if (option) {
    const csel = option.closest(".csel");
    savePanelField(csel.dataset.field, option.dataset.value);
    return;
  }

  const answeredBtn = e.target.closest(".answered-btn");
  if (answeredBtn) {
    const val = answeredBtn.dataset.answeredValue;
    savePanelField("answered", panelLead.answered === val ? "" : val);
    return;
  }

  const resetBtn = e.target.closest("#panel-timer-reset");
  if (resetBtn) {
    resetPanelTimer();
    return;
  }

  const editBtn = e.target.closest(".panel-note-edit-btn");
  if (editBtn) {
    editingPanelNoteId = Number(editBtn.dataset.noteId);
    renderLeadPanel();
    return;
  }

  const saveBtn = e.target.closest(".panel-note-edit-save");
  if (saveBtn) {
    savePanelNoteEdit(Number(saveBtn.dataset.noteId));
    return;
  }

  const cancelBtn = e.target.closest(".panel-note-edit-cancel");
  if (cancelBtn) {
    editingPanelNoteId = null;
    renderLeadPanel();
    return;
  }

  const deleteBtn = e.target.closest(".panel-note-delete-btn");
  if (deleteBtn) {
    deletePanelNote(Number(deleteBtn.dataset.noteId));
  }
});

document.getElementById("lead-panel").addEventListener("change", (e) => {
  const tagField = e.target.dataset.tagField;
  if (tagField) saveTagField(tagField, e.target.checked);
});

// checkbox tagu platformy - odswieza tylko podglad, nie caly panel, zeby popover z checkboxami
// zostal otwarty przy zaznaczaniu kilku naraz (jak w niche.js). Reczne dotkniecie tagow (nie
// import CSV) odznacza tez "verified" (patrz .verified-badge w prawym dolnym rogu ramki Social)
async function saveTagField(tagField, checked) {
  try {
    const body = { [tagField]: checked, social_verified: true };
    if (tagField === "tag_booksy" && checked && panelLead.has_social !== "Tak") body.has_social = "Booksy";
    const saved = await api.patch(`/api/leads/${leadId}`, body);
    panelLead = callerSuggested ? { ...saved, caller: panelLead.caller } : saved;

    const trigger = document.querySelector("#lead-panel .tags-trigger");
    if (trigger) trigger.innerHTML = tagsTriggerContent(panelLead, panelMeta);
  } catch (err) {
    alert("Błąd zapisu: " + err.message);
  }
}

document.getElementById("lead-panel").addEventListener("submit", (e) => {
  if (e.target.id !== "panel-note-form") return;
  e.preventDefault();
  addPanelNote();
});

// false = notatka sie nie zapisala (nie wolno wtedy przejsc do nastepnej firmy)
async function addPanelNote() {
  const input = document.getElementById("panel-note-input");
  const content = input ? input.value.trim() : "";
  if (!content) return true;
  try {
    panelLead.notes_list = await api.post(`/api/leads/${leadId}/notes`, { content });
    input.value = "";
    if (callerSuggested) await savePanelField("caller", panelLead.caller);
    else renderLeadPanel();
    return true;
  } catch (err) {
    alert("Błąd zapisu notatki: " + err.message);
    return false;
  }
}

document.getElementById("lead-panel").addEventListener("keydown", (e) => {
  if (e.target.id === "panel-note-input") {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      document.getElementById("panel-note-form").requestSubmit();
    }
    return;
  }
  if (e.target.classList.contains("panel-note-edit-input")) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      savePanelNoteEdit(editingPanelNoteId);
    } else if (e.key === "Escape") {
      editingPanelNoteId = null;
      renderLeadPanel();
    }
  }
});

// ---------- tryb dzwonienia: strzalki po liscie i wynik jednym kliknieciem ----------
// Liste (id firm po filtrach, w kolejnosci z tabeli) zapisuje niche.js przy otwieraniu rozmowy.
// Wejscie z innego miejsca (szukanie, Start) dziala tak samo, o ile firma jest na ostatniej liscie niszy.
let queue = { list: "", ids: [], index: -1 };
let answeredHere = false; // wynik tego telefonu jest juz zapisany - drugi raz go nie dopisujemy
let leaving = false;

function loadQueue(nicheSlug) {
  const list = params.get("lista") || nicheSlug;
  let ids = [];
  try {
    ids = JSON.parse(localStorage.getItem(`coldcalls.queue.${list}`)) || [];
  } catch {
    // uszkodzony wpis albo brak localStorage = brak strzalek
  }
  queue = { list, ids, index: ids.indexOf(Number(leadId)) };
  const on = queue.index >= 0 && ids.length > 1;
  document.body.classList.toggle("has-queue", on);
  document.querySelectorAll(".queue-arrow").forEach((btn) => {
    btn.hidden = !on;
    btn.disabled = queue.ids[queue.index + Number(btn.dataset.queue)] == null;
  });
}

// Przejscie do sasiedniej firmy. Niedokonczona notatka zapisuje sie przy tej, ktora zostawiasz.
async function goQueue(step, doneMsg = "") {
  const id = queue.index >= 0 ? queue.ids[queue.index + step] : null;
  if (id == null || leaving) return;
  leaving = true;
  const edited = document.querySelector(".panel-note-edit-input");
  if (edited) await savePanelNoteEdit(editingPanelNoteId);
  if ((edited && editingPanelNoteId != null) || !(await addPanelNote())) {
    leaving = false;
    return;
  }
  if (doneMsg) sessionStorage.setItem("coldcalls.done", doneMsg);
  location.href = `/script.html?${new URLSearchParams({ leadId: id, lista: queue.list })}`;
}

document.querySelectorAll(".queue-arrow").forEach((btn) => btn.addEventListener("click", () => goQueue(Number(btn.dataset.queue))));
document.addEventListener("keydown", (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || editMode) return;
  if (e.target.closest("input, textarea, select, [contenteditable], .claude") || document.querySelector(".term-pop, .csel.open, .tags-popover.open")) return;
  goQueue(step);
});
window.addEventListener("pageshow", (e) => e.persisted && location.reload()); // "wstecz" w przegladarce: swieze dane

const RESULTS = [
  { key: "no", label: "Nie odebrał", done: "nie odebrał" },
  { key: "later", label: "Oddzwonić", done: "oddzwonić", attr: "data-callback-open" },
  { key: "refused", label: "Nie chce", done: "nie chce" },
  { key: "meet", label: "Google Meet", attr: "data-term-open" },
];

function renderCallBar() {
  const bar = document.getElementById("call-bar");
  bar.innerHTML = RESULTS.map((r) => `<button type="button" class="call-result" data-result="${r.key}" ${r.attr || ""}>${r.label}</button>`).join("");
  bar.hidden = false;
}

// Odebral/nie odebral: pierwszy raz idzie do pola "Odebral?", kolejne telefony do tej samej firmy
// dopisuja sie do Prob (pole sie nie zmienia, a "Tak" z dawnej rozmowy ma zostac).
async function saveResult(answer, changes = {}) {
  const body = { ...changes };
  if (panelLead.answered !== answer && !(panelLead.answered === "Tak" && !answeredHere)) {
    body.answered = answer;
  } else if (!answeredHere) {
    try {
      await api.post(`/api/leads/${leadId}/attempts`, { outcome: answer === "Tak" ? "odebral" : "nie" });
      answeredHere = true;
    } catch (err) {
      alert("Błąd zapisu: " + err.message);
      return false;
    }
  }
  if (callerSuggested) body.caller = panelLead.caller;
  return Object.keys(body).length ? savePanel(body) : true;
}

async function finishCall(result, answer, changes) {
  const bar = document.getElementById("call-bar");
  bar.inert = true;
  const saved = await saveResult(answer, changes);
  bar.inert = false;
  if (!saved) return;
  if (queue.ids[queue.index + 1] != null && queue.index >= 0) return goQueue(1, `${panelLead.company_name}: ${result.done}`);
  calSyncToast(queue.index >= 0 ? "Zapisane. To była ostatnia firma z tej listy" : "Zapisane");
}

document.getElementById("call-bar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-result]");
  if (!btn) return;
  const result = RESULTS.find((r) => r.key === btn.dataset.result);
  if (result.key === "no") return finishCall(result, "Nie");
  // po odmowie nie ma juz do kogo oddzwaniac - stary termin nie moze wracac w "Najblizszych"
  if (result.key === "refused") return finishCall(result, "Tak", { interested: "nie", callback_when: "" });
  if (result.key === "later") {
    return openCallbackPicker({
      anchor: btn,
      value: panelLead.callback_when,
      onPick: (value) => value && finishCall(result, "Tak", { interested: "oddzwon_my", callback_when: value }),
    });
  }
  // po umowieniu Meeta zostajemy przy firmie: jest co zanotowac, a termin leci do kalendarza
  openTermPicker({
    anchor: btn,
    value: panelLead.google_term,
    caller: panelLead.caller || "",
    leadId: panelLead.id,
    onPick: async (value) => {
      if (value && (await saveResult("Tak"))) saveTerm({ interested: "google_meet", google_term: value, callback_when: "" });
    },
  });
});

async function loadLeadPanel() {
  const [meta, lead, me] = await Promise.all([api.get("/api/meta"), api.get(`/api/leads/${leadId}`), api.get("/api/auth/me")]);
  panelMeta = meta;
  panelLead = lead;
  // "Kto dzwoni" pusty - domyslnie Ty (zazwyczaj to Ty dzwonisz), ale zawsze edytowalne -
  // przydaje sie, gdy dzwonicie "za" siebie nawzajem
  if (!panelLead.caller) {
    panelLead.caller = me.user.display_name;
    callerSuggested = true;
  }

  // decyzja juz zapadla w poprzedniej wizycie - pokaz zapisany czas zamrozony, nie startuj
  // stopera od zera (patrz decision_seconds - kolumna leads.decision_seconds)
  if (panelLead.decision_seconds != null) {
    panelTimerFrozenAt = panelTimerStart + panelLead.decision_seconds * 1000;
  } else {
    panelTimerInterval = setInterval(renderPanelTimer, 1000);
  }
  renderLeadPanel();
  renderCallBar();
  const done = sessionStorage.getItem("coldcalls.done");
  sessionStorage.removeItem("coldcalls.done");
  if (done) calSyncToast(`Zapisane. ${done}`);
}

Promise.all([render(), loadLeadPanel()]).catch((err) => {
  document.getElementById("script-body").innerHTML = `<div class="empty-state">Nie udało się wczytać leada: ${escapeHtml(err.message)}</div>`;
});
loadMeets(); // zajete terminy do kalendarzyka przy "Termin Google Meet" (#12)
pingOnlinePresence(); // "jestem na scheme rozmowy" - patrz auth-widget.js
