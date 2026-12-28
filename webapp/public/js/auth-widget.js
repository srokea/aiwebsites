// Wspolny widget "zalogowany jako" - dolaczany na kazdej z 3 samodzielnych stron appki
// (index.html, niche.html, script.html) obok api.js. Renderuje sie w slocie #user-widget,
// jesli strona go ma; panel ustawien profilu buduje sam (nie duplikujemy modala w kazdym HTML-u).

let currentUser = null;

// avatarGlyphHtml/initials - wspolne z login.js/index.js, patrz public/js/api.js

// ---------- "jestem w appce" - globalny heartbeat obecnosci dla stron BEZ wlasnej logiki
// obecnosci (dashboard, scheme rozmowy - patrz index.js/script.js). niche.js ma wlasna,
// bogatsza wersje (per lead/nisza), wiec ten heartbeat NIE odpala sie tu automatycznie -
// wywolujemy go jawnie tylko tam, gdzie nie ma nic dokladniejszego do zaraportowania.
function pingOnlinePresence() {
  api.post("/api/presence", { lead_id: 0, niche_id: 0 }).catch(() => {});
}

// zamkniecie karty/nawigacja gdziekolwiek w appce = koniec obecnosci - wspolne dla wszystkich
// 3 stron (niche.js ma dodatkowo wlasny taki sam listener dla swojego przypadku, podwojne
// wywolanie jest nieszkodliwe - druga strona po prostu kasuje juz skasowany wiersz)
window.addEventListener("pagehide", () => {
  navigator.sendBeacon("/api/presence/leave");
});

function renderWidget() {
  const slot = document.getElementById("user-widget");
  if (!slot || !currentUser) return;
  // wlasny kolor uzytkownika - uzywany np. do podswietlenia "na czym teraz jestem" w niche.js
  document.documentElement.style.setProperty("--user-color", currentUser.color || "#6090e0");

  // Wyloguj tylko w glownym panelu (index.html) - na niszy/scheme rozmowy tylko avatar+profil
  const isMainPage = location.pathname === "/" || location.pathname === "/index.html";
  const logoutBtn = isMainPage
    ? `
    <button type="button" class="icon-btn user-widget-logout" id="user-widget-logout" title="Wyloguj">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3v8"/>
        <path d="M18.36 6.64a9 9 0 1 1-12.73 0"/>
      </svg>
    </button>`
    : "";

  // dzwonek jest wszedzie oprocz ekranu rozmowy (w trakcie telefonu nic nie ma odciagac)
  const bellBtn =
    location.pathname === "/script.html"
      ? ""
      : `
    <button type="button" class="icon-btn notif-bell" id="notif-bell" title="Powiadomienia" aria-haspopup="true" aria-expanded="false">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
      <span class="notif-bell-count hidden" id="notif-bell-count"></span>
    </button>`;

  const inBaza = location.pathname === "/baza.html";
  const bazaLink =
    location.pathname === "/script.html"
      ? ""
      : `
    <a class="icon-btn baza-link" href="/baza.html" title="Baza: samouczek, strony klientów, pomysły, dokumenty" aria-label="Baza"${inBaza ? ' aria-current="page"' : ""}>
      ${navSvg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.01"/>')}
    </a>`;

  slot.innerHTML = `
    <button type="button" class="user-widget-btn" id="user-widget-open" title="Profil i ustawienia">
      ${avatarGlyphHtml(currentUser, 38)}
      <span class="user-widget-name">${escapeHtml(currentUser.display_name)}</span>
    </button>
    ${bazaLink}
    ${bellBtn}
    ${logoutBtn}
  `;
  document.getElementById("user-widget-open").addEventListener("click", openProfileModal);
  document.getElementById("user-widget-logout")?.addEventListener("click", doLogout);
  document.getElementById("notif-bell")?.addEventListener("click", toggleNotifPanel);
  if (bellBtn) refreshNotifCount();
}

// ---------- wspolne menu (komputer: pasek na srodku, nad tytulem; telefon: na dole ekranu).
// Profil z Baza i dzwonkiem siedzi po prawej stronie tytulu. Nowa strona w appce = jeden wpis tutaj; nowa aplikacja
// (jak Cold Call) = wpis w APP_VIEWS w api.js; Baza siedzi przy dzwonku (renderWidget). Ekran
// rozmowy (script.html) celowo menu nie ma - w trakcie telefonu nic nie ma odciagac od schematu.
const NAV_ITEMS = [
  { href: "/", label: "Start", pages: ["/", "/index.html"], icon: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>' },
  { href: "/aplikacje.html", label: "Aplikacje", pages: ["/aplikacje.html", ...APP_VIEWS.flatMap((a) => a.pages)], icon: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>' },
  { href: "/kalendarz.html", label: "Kalendarz", icon: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>' },
  { href: "/klienci.html", label: "Klienci", pages: ["/klienci.html", "/klient.html"], icon: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>' },
  { href: "/kasa.html", label: "Kasa", icon: '<rect x="2.5" y="6" width="19" height="13" rx="2.5"/><path d="M2.5 10.5h19M6.5 15h4"/>' },
  { href: "/statystyki.html", label: "Statystyki", icon: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>' },
];
const navSvg = (icon) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;

// numer wersji (?v=…), ktory serwer dokleja plikom w HTML. Bez niego Cloudflare kaze przegladarce
// trzymac stary plik przez 4 godziny po aktualizacji (patrz ASSET_VERSION w server/index.js).
const ASSET_QUERY = new URL(document.currentScript.src).search;

function renderAppNav() {
  const map = document.querySelector(".map-ui");
  const host = document.querySelector(".wrap:not(.script-wrap)") || map;
  if (!host || document.querySelector(".app-nav")) return;
  const isActive = (it) => (it.pages || [it.href]).includes(location.pathname);
  const nav = document.createElement("nav");
  nav.className = "app-nav";
  nav.setAttribute("aria-label", "Główne menu");
  nav.innerHTML = NAV_ITEMS.map(
    (it) => `<a class="app-nav-link" href="${it.href}"${isActive(it) ? ' aria-current="page"' : ""}>${navSvg(it.icon)}<span>${it.label}</span></a>`
  ).join("");
  const strip = appSwitch();
  document.body.classList.add("has-nav");
  // czat z Claude: wszedzie tam, gdzie jest menu
  document.body.append(Object.assign(document.createElement("script"), { src: `/js/assistant.js${ASSET_QUERY}` }));
  if (map) return map.append(nav, strip);

  // Menu jest poza .wrap: na telefonie jest przyklejone do dolu ekranu, a .wrap ma wlasna
  // warstwe (z-index 2) i zostaloby pod plakietka "x/10 dzisiaj".
  host.before(nav);

  const topbar = host.querySelector(".topbar");
  const slot = document.getElementById("app-switch-slot"); // Start: przelacznik nad "Najblizsze"
  if (slot) slot.replaceWith(strip);
  else if (strip) (document.getElementById("global-search-bar") || topbar).after(strip);
}

// Zegar: wywoluje draw(Date) od razu i potem rowno ze zmiana minuty
function everyMinute(draw) {
  draw(new Date());
  setTimeout(() => everyMinute(draw), 60000 - (Date.now() % 60000) + 50);
}
const clockTime = (d) => d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });

// ---------- pasek pod tytulem ----------
// W srodku aplikacji sa tylko jej wlasne zakladki (Mapa / Karty); inna aplikacje wybiera sie w
// "Aplikacje". Na stronach wspolnych to filtr: strona slucha "appchange" i pyta o currentApp().
const FILTER_PAGES = ["/", "/index.html", "/kasa.html", "/klienci.html", "/statystyki.html"];

function appSwitch() {
  if (pageApp ? !pageApp.tabs : !FILTER_PAGES.includes(location.pathname)) return null;
  const el = document.createElement("div");
  el.className = "app-switch";
  if (pageApp) {
    el.innerHTML = `<nav class="app-tabs" aria-label="${pageApp.label}">${pageApp.tabs
      .map(([href, label]) => `<a href="${href}"${href === location.pathname ? ' aria-current="page"' : ""}>${label}</a>`)
      .join("")}</nav>`;
    return el;
  }
  const inner = (a) => `<span>${a.icon ? navSvg(a.icon) : ""}${a.label}</span>`;
  el.innerHTML = `<div class="app-seg" role="group" aria-label="Pokaż dane z">${[{ value: "all", label: "Wszystko" }, ...APP_VIEWS]
    .map((a) => `<button type="button" data-app-value="${a.value}" aria-pressed="${a.value === currentApp()}">${inner(a)}</button>`)
    .join("")}</div>`;
  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-app-value]");
    if (!btn || btn.dataset.appValue === currentApp()) return;
    for (const b of el.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn));
    setCurrentApp(btn.dataset.appValue);
  });
  return el;
}
renderAppNav();

async function doLogout() {
  await api.post("/api/auth/logout", {});
  location.href = "/login.html";
}

async function initAuthWidget() {
  try {
    const { user } = await api.get("/api/auth/me");
    currentUser = user;
    renderWidget();
  } catch {
    // api.js juz obsluzyl 401 (redirect na /login.html) - tu nic wiecej nie trzeba robic
  }
}

// ---------- modal profilu (budowany raz, doklejany do body przy pierwszym otwarciu) ----------

let profileModalEl = null;
let profileMeta = null;
let profileUsers = [];
let editingUserId = null;
let pendingProfileColor = "";
let avatarMode = "emoji";

function buildProfileModal() {
  const el = document.createElement("div");
  el.className = "modal-overlay hidden";
  el.id = "profile-modal";
  el.innerHTML = `
    <div class="modal">
      <h3>Profil</h3>
      <form id="profile-form">
        <div id="profile-user-picker"></div>

        <label for="profile-name">Wyświetlana nazwa</label>
        <input type="text" id="profile-name" required>

        <label>Avatar</label>
        <div class="avatar-editor">
          <div class="avatar-preview" id="profile-avatar-preview"></div>
          <div class="avatar-editor-controls">
            <div class="avatar-mode-toggle" id="avatar-mode-toggle">
              <button type="button" class="avatar-mode-btn" data-mode="emoji">Emoji</button>
              <button type="button" class="avatar-mode-btn" data-mode="photo">Zdjęcie</button>
            </div>
            <div id="avatar-mode-emoji">
              <input type="text" id="profile-avatar" maxlength="4" placeholder="np. 🐺 albo SM">
            </div>
            <div id="avatar-mode-photo" class="hidden">
              <input type="file" id="profile-avatar-file" accept="image/png,image/jpeg,image/webp" hidden>
              <div class="avatar-photo-actions">
                <button type="button" class="btn" id="profile-avatar-upload-btn">Wgraj zdjęcie</button>
                <button type="button" class="btn danger" id="profile-avatar-remove-btn">Usuń zdjęcie</button>
              </div>
              <div class="hint">JPG, PNG lub WEBP, max 2 MB.</div>
            </div>
          </div>
        </div>

        <label>Kolor</label>
        <div class="color-swatches" id="profile-color-swatches"></div>

        <div class="error" id="profile-error" style="display:none;"></div>

        <div class="actions">
          <button type="button" class="btn" id="profile-cancel">Anuluj</button>
          <button type="submit" class="btn primary">Zapisz</button>
        </div>
      </form>

      <div class="modal-divider"></div>

      <button type="button" class="btn" id="profile-password-toggle" style="width:100%;"></button>
      <form id="profile-password-form" class="hidden">
        <div id="profile-password-current-wrap">
          <label for="profile-current-password">Bieżące hasło</label>
          <input type="password" id="profile-current-password" autocomplete="current-password">
        </div>
        <label for="profile-new-password">Nowe hasło</label>
        <input type="password" id="profile-new-password" autocomplete="new-password">

        <div class="error" id="profile-password-error" style="display:none;"></div>

        <div class="actions">
          <button type="button" class="btn" id="profile-password-cancel">Anuluj</button>
          <button type="submit" class="btn primary">Zresetuj</button>
        </div>
      </form>

      <div class="modal-divider"></div>
      <div class="bg-pick" role="group" aria-label="Tło apki">
        <span class="bg-pick-label">Tło apki (na tym urządzeniu)</span>
        <div class="bg-pick-list">${BACKGROUNDS.map((b) => `<button type="button" data-bg-value="${b[0]}" aria-pressed="${b[0] === currentBackground()}"><i data-bg="${b[0]}" style="${backgroundStyle(b, "900px 562px")}"></i>${b[1]}</button>`).join("")}</div>
      </div>

      <div class="modal-divider"></div>
      <!-- parowanie kalendarza iCloud (calendar-sync.js) - zawsze dotyczy zalogowanej osoby -->
      <div data-calsync-slot="profile"></div>
    </div>
  `;
  document.body.appendChild(el);

  el.addEventListener("click", (e) => {
    if (e.target.id === "profile-modal") closeProfileModal();
  });
  document.getElementById("profile-cancel").addEventListener("click", closeProfileModal);
  el.querySelector(".bg-pick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bg-value]");
    if (!btn) return;
    setBackground(btn.dataset.bgValue);
    for (const b of el.querySelectorAll("[data-bg-value]")) b.setAttribute("aria-pressed", String(b === btn));
  });
  document.getElementById("profile-color-swatches").addEventListener("click", (e) => {
    const swatch = e.target.closest(".color-swatch");
    if (!swatch) return;
    pendingProfileColor = swatch.dataset.color;
    renderProfileColorSwatches();
  });
  document.getElementById("profile-form").addEventListener("submit", submitProfileForm);

  document.getElementById("avatar-mode-toggle").addEventListener("click", (e) => {
    const btn = e.target.closest(".avatar-mode-btn");
    if (btn) setAvatarMode(btn.dataset.mode);
  });
  document.getElementById("profile-avatar-upload-btn").addEventListener("click", () => {
    document.getElementById("profile-avatar-file").click();
  });
  document.getElementById("profile-avatar-file").addEventListener("change", handleAvatarFileChange);
  document.getElementById("profile-avatar-remove-btn").addEventListener("click", removeAvatarPhoto);

  document.getElementById("profile-password-toggle").addEventListener("click", expandPasswordSection);
  document.getElementById("profile-password-cancel").addEventListener("click", (e) => {
    e.preventDefault();
    collapsePasswordSection();
  });
  document.getElementById("profile-password-form").addEventListener("submit", submitPasswordForm);

  return el;
}

function renderProfileColorSwatches() {
  const colors = profileMeta ? profileMeta.nicheColors : [];
  document.getElementById("profile-color-swatches").innerHTML = ["", ...colors]
    .map((c) => {
      const cls = `color-swatch ${c === pendingProfileColor ? "active" : ""} ${c ? "" : "none"}`;
      return `<button type="button" class="${cls}" data-color="${c}" style="${c ? `background:${c}` : ""}" title="${c || "Brak koloru"}">${c ? "" : "✕"}</button>`;
    })
    .join("");
}

function setAvatarMode(mode) {
  avatarMode = mode;
  document.querySelectorAll(".avatar-mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  document.getElementById("avatar-mode-emoji").classList.toggle("hidden", mode !== "emoji");
  document.getElementById("avatar-mode-photo").classList.toggle("hidden", mode !== "photo");
}

function collapsePasswordSection() {
  document.getElementById("profile-password-form").classList.add("hidden");
  document.getElementById("profile-password-toggle").classList.remove("hidden");
  document.getElementById("profile-current-password").value = "";
  document.getElementById("profile-new-password").value = "";
  document.getElementById("profile-password-error").style.display = "none";
}

function expandPasswordSection() {
  document.getElementById("profile-password-toggle").classList.add("hidden");
  document.getElementById("profile-password-form").classList.remove("hidden");
  const isSelf = editingUserId === currentUser.id;
  document.getElementById(isSelf ? "profile-current-password" : "profile-new-password").focus();
}

function renderUserPicker() {
  const wrap = document.getElementById("profile-user-picker");
  if (currentUser.role !== "admin" || profileUsers.length <= 1) {
    wrap.innerHTML = "";
    return;
  }
  wrap.innerHTML = `
    <label for="profile-user-select">Edytujesz profil</label>
    <select id="profile-user-select">
      ${profileUsers
        .map((u) => `<option value="${u.id}" ${u.id === editingUserId ? "selected" : ""}>${escapeHtml(u.display_name)}${u.id === currentUser.id ? " (Ty)" : ""}</option>`)
        .join("")}
    </select>
  `;
  document.getElementById("profile-user-select").addEventListener("change", (e) => {
    editingUserId = Number(e.target.value);
    fillProfileFormForEditingUser();
  });
}

function fillProfileFormForEditingUser() {
  const target = profileUsers.find((u) => u.id === editingUserId) || currentUser;
  document.getElementById("profile-name").value = target.display_name;
  document.getElementById("profile-avatar").value = target.avatar_kind === "photo" ? "" : target.avatar || "";
  document.getElementById("profile-avatar-preview").innerHTML = avatarGlyphHtml(target, 64);
  setAvatarMode(target.avatar_kind === "photo" ? "photo" : "emoji");
  pendingProfileColor = target.color || "";
  renderProfileColorSwatches();

  // haslo: dla samego siebie trzeba podac biezace, admin resetujacy komus innemu - nie
  const isSelf = editingUserId === currentUser.id;
  document.getElementById("profile-password-toggle").textContent = isSelf ? "Zmień hasło" : `Zresetuj hasło — ${target.display_name}`;
  document.getElementById("profile-password-current-wrap").style.display = isSelf ? "" : "none";
  collapsePasswordSection();
}

async function openProfileModal() {
  if (!profileModalEl) profileModalEl = buildProfileModal();
  document.getElementById("profile-error").style.display = "none";
  editingUserId = currentUser.id;

  try {
    [profileMeta, profileUsers] = await Promise.all([api.get("/api/meta"), api.get("/api/users")]);
  } catch {
    profileMeta = profileMeta || { nicheColors: [] };
    profileUsers = profileUsers.length ? profileUsers : [currentUser];
  }

  renderUserPicker();
  fillProfileFormForEditingUser();
  if (typeof loadCalSyncStatus === "function") {
    renderCalSyncSlots();
    loadCalSyncStatus();
  }
  profileModalEl.classList.remove("hidden");
}

function closeProfileModal() {
  if (profileModalEl) profileModalEl.classList.add("hidden");
}

// wspolna koncowka po kazdej zmianie avatara/nicku/koloru (zapis formularza, wgranie/usuniecie
// zdjecia) - aktualizuje lokalny cache, widget w topbarze (jesli edytowany to Ty) i sam formularz
function applyUpdatedUser(updated) {
  const idx = profileUsers.findIndex((u) => u.id === updated.id);
  if (idx >= 0) profileUsers[idx] = updated;
  if (updated.id === currentUser.id) {
    currentUser = updated;
    renderWidget();
  }
  if (updated.id === editingUserId) fillProfileFormForEditingUser();
  renderUserPicker();
}

async function submitProfileForm(e) {
  e.preventDefault();
  const errorEl = document.getElementById("profile-error");
  errorEl.style.display = "none";
  try {
    const body = { display_name: document.getElementById("profile-name").value.trim(), color: pendingProfileColor };
    if (avatarMode === "emoji") body.avatar = document.getElementById("profile-avatar").value.trim();
    applyUpdatedUser(await api.patch(`/api/users/${editingUserId}`, body));
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = "block";
  }
}

async function handleAvatarFileChange(e) {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const errorEl = document.getElementById("profile-error");
  errorEl.style.display = "none";
  try {
    const formData = new FormData();
    formData.append("photo", file);
    applyUpdatedUser(await api.postForm(`/api/users/${editingUserId}/avatar-photo`, formData));
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = "block";
  }
}

async function removeAvatarPhoto() {
  const errorEl = document.getElementById("profile-error");
  errorEl.style.display = "none";
  try {
    applyUpdatedUser(await api.patch(`/api/users/${editingUserId}`, { avatar: "" }));
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = "block";
  }
}

async function submitPasswordForm(e) {
  e.preventDefault();
  const errorEl = document.getElementById("profile-password-error");
  errorEl.style.display = "none";
  const newPassword = document.getElementById("profile-new-password").value;
  const isSelf = editingUserId === currentUser.id;

  try {
    if (isSelf) {
      await api.post(`/api/users/${editingUserId}/password`, {
        currentPassword: document.getElementById("profile-current-password").value,
        newPassword,
      });
    } else {
      await api.post(`/api/users/${editingUserId}/reset-password`, { newPassword });
    }
    collapsePasswordSection();
    alert("Hasło zapisane.");
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = "block";
  }
}

// ---------- dzwonek ----------
// Serwer liczy sprawy z biezacego stanu (GET /api/notifications), wiec pozycja znika sama, gdy jest
// zalatwiona. Liczba na dzwonku = zalegle + na dzis.

let notifPanelEl = null;
let notifData = null;
const NOTIF_KIND_LABEL = { meet: "Meet", callback: "Oddzwoń", sms: "SMS", bill: "Rachunek", contract: "Umowa", nfc: "Karta", reminder: "Pamiętaj" };
const NOTIF_VISIBLE = 5; // dluzsza grupa zwija sie do "Pokaz wszystkie"

async function fetchNotifications() {
  try {
    notifData = await api.get("/api/notifications");
  } catch {
    notifData = notifData || { today: "", count: 0, groups: [] };
  }
  return notifData;
}

async function refreshNotifCount() {
  const { count } = await fetchNotifications();
  const el = document.getElementById("notif-bell-count");
  if (!el) return;
  el.textContent = count > 99 ? "99+" : count;
  el.classList.toggle("hidden", !count);
  document.getElementById("notif-bell").title = count ? `Powiadomienia: ${count} na dziś i zaległych` : "Powiadomienia";
}

function closeNotifPanel() {
  if (notifPanelEl) notifPanelEl.remove();
  notifPanelEl = null;
  document.getElementById("notif-bell")?.setAttribute("aria-expanded", "false");
}

function notifAgo(iso, today) {
  const days = Math.round((new Date(`${today}T00:00:00`) - new Date(`${iso}T00:00:00`)) / 86400000);
  return days === 1 ? "od wczoraj" : `od ${days} dni`;
}

function notifGroupHtml(g, today) {
  const row = (it, i) => `
    <div class="notif-row${i >= NOTIF_VISIBLE ? " is-more" : ""}">
    <a class="notif-item" href="${escapeHtml(it.href)}">
      <span class="notif-item-kind ${it.kind}">${NOTIF_KIND_LABEL[it.kind] || it.kind}</span>
      <span class="notif-item-body">
        <span class="notif-item-company">${escapeHtml(it.company)}</span>
        <span class="notif-item-meta">${[g.key === "zalegle" ? notifAgo(it.date, today) : it.label, it.niche_name].filter(Boolean).map(escapeHtml).join(" · ")}</span>
      </span>
    </a>
    ${it.kind === "reminder" ? `<button type="button" class="notif-done" data-done="${it.id}" title="Zrobione" aria-label="Zrobione: ${escapeHtml(it.company)}">✓</button>` : ""}
    </div>`;
  return `
    <section class="notif-day notif-day--${g.key}">
      <div class="notif-day-head">${escapeHtml(g.label)} <span>${g.items.length}</span></div>
      ${g.items.map(row).join("")}
      ${g.items.length > NOTIF_VISIBLE ? `<button type="button" class="notif-more">Pokaż wszystkie (${g.items.length})</button>` : ""}
    </section>`;
}

async function toggleNotifPanel() {
  if (notifPanelEl) return closeNotifPanel();
  const bell = document.getElementById("notif-bell");
  if (!bell) return;
  const data = notifData || (await fetchNotifications());

  const pop = document.createElement("div");
  pop.className = "notif-panel";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Powiadomienia");
  pop.innerHTML = data.groups.length
    ? data.groups.map((g) => notifGroupHtml(g, data.today)).join("")
    : `<div class="notif-empty">Wszystko ogarnięte. Nic nie czeka.</div>`;
  pop.addEventListener("click", async (e) => {
    const done = e.target.closest(".notif-done");
    if (done) {
      done.disabled = true;
      try {
        await api.patch(`/api/reminders/${done.dataset.done}`, { done: true });
        done.closest(".notif-row").classList.add("is-done");
        document.dispatchEvent(new Event("mmates:zmiana"));
      } catch (err) {
        done.disabled = false;
        alert(err.message);
      }
      return;
    }
    const more = e.target.closest(".notif-more");
    if (!more) return;
    more.closest(".notif-day").classList.add("is-open");
    more.hidden = true; // nie remove(): klik "poza panelem" uznalby usuniety przycisk za obcy
  });
  document.body.appendChild(pop);
  notifPanelEl = pop;
  bell.setAttribute("aria-expanded", "true");

  const r = bell.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  if (window.innerWidth > 600) {
    const right = Math.max(12, window.innerWidth - r.right);
    pop.style.right = `${Math.min(right, window.innerWidth - pop.offsetWidth - 12)}px`;
  }
  refreshNotifCount(); // swieza liczba na dzwonku; sama lista odswiezy sie przy kolejnym otwarciu
}

document.addEventListener("click", (e) => {
  if (notifPanelEl && !notifPanelEl.contains(e.target) && !e.target.closest("#notif-bell")) closeNotifPanel();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeNotifPanel();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && document.getElementById("notif-bell")) refreshNotifCount();
});

// cos sie zmienilo bez przeladowania strony (Claude cos zapisal, odhaczone przypomnienie)
document.addEventListener("mmates:zmiana", refreshNotifCount);
setInterval(() => document.visibilityState === "visible" && document.getElementById("notif-bell") && refreshNotifCount(), 5 * 60 * 1000);

const authReady = initAuthWidget(); // Start czeka na to z lista "Tylko moje"
