// Brak wazniej sesji (wygasla, wylogowano w innej karcie) - kazde wywolanie API konczy sie
// 401, wiec to jedno miejsce wystarczy, zeby zawsze odeslac z powrotem na ekran logowania.
// Wyjatek: sam formularz logowania tez leci przez api.post("/api/auth/login", ...), a jego
// 401 (zle haslo) NIE ma przekierowywac - stad sprawdzenie sciezki ponizej.
function handleUnauthorized(url) {
  if (url.startsWith("/api/auth/login")) return false;
  location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
  return true;
}

async function apiFail(res) {
  if (res.status === 401 && handleUnauthorized(res.url.replace(location.origin, ""))) {
    return new Promise(() => {}); // przekierowanie w toku - nie odpalaj dalszej obslugi bledu
  }
  throw new Error((await res.json().catch(() => ({}))).error || `Blad ${res.status}`);
}

const api = {
  async get(url) {
    const res = await fetch(url);
    if (!res.ok) return apiFail(res);
    return res.json();
  },
  async patch(url, body) {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return apiFail(res);
    return res.json();
  },
  async post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return apiFail(res);
    return res.json();
  },
  async put(url, body) {
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return apiFail(res);
    return res.json();
  },
  async del(url) {
    const res = await fetch(url, { method: "DELETE" });
    if (!res.ok) return apiFail(res);
    return res.json();
  },
  async postForm(url, formData) {
    const res = await fetch(url, { method: "POST", body: formData });
    if (!res.ok) return apiFail(res);
    return res.json();
  },
};

// Linearne ikonki do kafelkow statystyk (stroke, dziedzicza kolor przez currentColor) -
// wspolne dla strony glownej i widoku niszy, zeby styl byl identyczny.
const STAT_ICONS = {
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  trend: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>',
};

function statIcon(name) {
  const paths = STAT_ICONS[name];
  if (!paths) return "";
  return `<svg class="stat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function progressClass(pct) {
  if (pct >= 70) return "high";
  if (pct >= 30) return "mid";
  return "low";
}

// Klasa pilnosci terminu wg dni do niego - wspolna dla list na dashboardzie i kolumny
// Reminder w tabeli niszy, zeby te same terminy mialy wszedzie ten sam kolor.
// Skala: 2 dni = zolty, 1 dzien = pomaranczowy, dzis = czerwony, po terminie = mocniejszy czerwony.
function urgencyClass(diffDays) {
  if (diffDays < 0) return "r-overdue";
  if (diffDays === 0) return "r-due";
  if (diffDays === 1) return "r-d1";
  if (diffDays === 2) return "r-d2";
  return "r-future";
}

// created_at z SQLite to UTC ("YYYY-MM-DD HH:MM:SS") - dopiero z "Z" na koncu
// przegladarka przeliczy je na czas lokalny
function noteDateLabel(createdAt) {
  const d = new Date(createdAt.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return createdAt;
  return `${d.toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" })} · ${d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}`;
}

// tel: link - Phone Link (Windows) i macOS/iPhone Continuity oba obsluguja ten sam schemat URI,
// wiec dziala identycznie u obu bez zadnej detekcji platformy. Numery PL bez prefiksu -> +48.
// Uzywane na podstronie scheme (script.js), gdzie realnie dzwoni sie z telefonu w naglowku.
function telHref(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.length === 9 ? `+48${digits}` : `+${digits}`;
}

// "500100200" -> "500 100 200" (tabela niszy i naglowek rozmowy)
function formatPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

// link "szukaj w Google" po nazwie firmy + miescie - wspolne dla niche.js (kolumna Firma)
// i script.js (naglowek scheme rozmowy)
function companyGoogleSearchHref(lead) {
  return `https://www.google.com/search?q=${encodeURIComponent(`${lead.company_name} ${lead.city}`.trim())}`;
}

// Kopiowanie dziala tez po zwyklym http (appka chodzi na http://...:3000), gdzie
// navigator.clipboard w ogole nie istnieje - stad fallback na stara metode z <textarea>.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // np. odmowa uprawnien - lecimy fallbackiem ponizej
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed; top:-1000px; opacity:0;";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

// Weekend = "rest day" dla licznika dziennego celu (patrz uzycie w index.js / niche.js) -
// sob/niedz nie ma planu dzwonienia, wiec 0/20 wygladaloby jak zaleglosc, a to po prostu wolne.
function isRestDay() {
  const day = new Date().getDay();
  return day === 0 || day === 6;
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Miasta wieloczlonowe skracamy tam, gdzie liczy sie kazdy znak (tabela leadow, panel
// Najblizsze - #8, przygotowanie pod wezsze ekrany): pierwszy czlon zostaje pelny, kolejne
// skracaja sie do inicjalu z kropka ("Piotrków Trybunalski" -> "Piotrków T."). Nazwy
// jednoczlonowe ("Warszawa") zostaja bez zmian.
function shortCity(city) {
  const words = String(city || "").trim().split(/\s+/);
  if (words.length < 2) return city || "";
  return [words[0], ...words.slice(1).map((w) => `${w.charAt(0)}.`)].join(" ");
}

// ---------- avatar (emoji/zdjecie/inicjaly) - wspolne dla login.js (kafelki), auth-widget.js
// (topbar) i index.js (dashboard: kto jest w niszy / czyj to lead) ----------
function initials(user) {
  return (user.display_name || user.username || "?").trim().charAt(0).toUpperCase();
}

function avatarGlyphHtml(user, size) {
  if (user.avatar_kind === "photo" && user.avatar) {
    return `<img class="user-avatar" style="width:${size}px;height:${size}px;" src="${escapeHtml(user.avatar)}" alt="">`;
  }
  const glyph = user.avatar ? user.avatar : initials(user);
  const color = user.color || "#666";
  return `<span class="user-avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.46)}px;background:${color}22;color:${color};border-color:${color}55;">${escapeHtml(glyph)}</span>`;
}

// ---------- dropdown z kropka koloru (.csel) - wspolne dla niche.js (tabela leadow) i
// script.js (panel boczny scheme rozmowy), zeby oba miejsca mialy identyczny wyglad/zachowanie ----------

// Uniwersalny dropdown. `attr` trafia na kontener (data-field dla wiersza/panelu / data-filter dla paska).
function cselHtml({ attr, options, currentValue, emptyOption = null, currentOverride = null }) {
  const full = emptyOption ? [emptyOption, ...options] : options;
  const current = currentOverride || full.find((o) => o.value === currentValue) || full[0];
  const optsHtml = full
    .map(
      (o) => `
      <div class="csel-option ${o.value === currentValue ? "active" : ""}" data-value="${escapeHtml(o.value)}">
        <span class="dot" style="background:${o.color}"></span>${escapeHtml(o.label)}
      </div>`
    )
    .join("");
  return `
    <div class="csel" ${attr}>
      <div class="csel-trigger" style="color:${current.color}">
        <span class="dot" style="background:${current.color}"></span>${escapeHtml(current.label)}
      </div>
      <div class="csel-menu">${optsHtml}</div>
    </div>
  `;
}

const fieldCsel = (field, options, currentValue, emptyLabel) =>
  cselHtml({
    attr: `data-field="${field}"`,
    options,
    currentValue,
    emptyOption: emptyLabel ? { value: "", label: emptyLabel, color: "#666" } : null,
  });

function closeAllPopovers() {
  document.querySelectorAll(".csel.open, .tags-popover.open").forEach((el) => el.classList.remove("open"));
}

document.addEventListener("click", (e) => {
  document.querySelectorAll(".csel.open, .tags-popover.open").forEach((el) => {
    if (!el.contains(e.target)) el.classList.remove("open");
  });
});

// ikonki platform do odznak tagow (patrz platformBadge ponizej) - prawdziwe logo. Instagram/
// Facebook/YouTube to wektorowe SVG (Simple Icons, CC0). Booksy nie ma publicznego samodzielnego
// SVG (ich brand kit to wylacznie wordmark "booksy"), wiec to prawdziwa ikonka ich apki
// mobilnej (Google Play, 512x512 -> przeskalowana lokalnie do 64x64) wbudowana jako base64 PNG.
const PLATFORM_ICONS = {
  // viewBox celowo szerszy niz "0 0 24 24" (dodany margines po -3 z kazdej strony) - ta
  // konkretna ikonka (Simple Icons) jest rysowana "pod korek" calego swojego wlasnego 24x24,
  // bez zapasu, wiec w okraglej odznace (.platform-badge, overflow:hidden) rogi delikatnie
  // dotykaly obciecia. Inne platformy maja zapas wbudowany we wlasna geometrie, nie potrzebuja tego.
  instagram: `<svg viewBox="-3 -3 30 30" fill="white"><path d="M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"/></svg>`,
  facebook: `<svg viewBox="0 0 24 24" fill="white"><path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg>`,
  booksy: `<img src="data:image/png;base64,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" alt="Booksy" width="24" height="24" style="display:block;">`,
  youtube: `<svg viewBox="0 0 24 24" fill="white"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>`,
  // Oficjalne logo TikToka to trzy kopie tej samej "nutki" przesuniete o kilka px: cyjanowa
  // w lewo-gore, rozowa w prawo-dol, czarna na wierzchu wysrodkowana - stad ten "neonowy"
  // efekt na krawedziach. Dziala tylko na CZARNYM tle (patrz PLATFORM_META.tiktok w
  // constants.js) - czarna kopia ma zlewac sie z tlem, widac tylko kolorowe "cienie".
  tiktok: `<svg viewBox="0 0 16 16">
    <path fill="#25F4EE" transform="translate(-0.7,-0.6)" d="M9 0h1.98c.144.715.54 1.617 1.235 2.512C12.895 3.389 13.797 4 15 4v2c-1.753 0-3.07-.814-4-1.829V11a5 5 0 1 1-5-5v2a3 3 0 1 0 3 3z"/>
    <path fill="#FE2C55" transform="translate(0.7,0.6)" d="M9 0h1.98c.144.715.54 1.617 1.235 2.512C12.895 3.389 13.797 4 15 4v2c-1.753 0-3.07-.814-4-1.829V11a5 5 0 1 1-5-5v2a3 3 0 1 0 3 3z"/>
    <path fill="#000" d="M9 0h1.98c.144.715.54 1.617 1.235 2.512C12.895 3.389 13.797 4 15 4v2c-1.753 0-3.07-.814-4-1.829V11a5 5 0 1 1-5-5v2a3 3 0 1 0 3 3z"/>
  </svg>`,
};

// ---------- znaczek "verified" (#6) - w prawym dolnym rogu ramki Social, gdy ktos recznie
// poprawil tagi platform (patrz social_verified w niche.js/script.js). 12-ramienna rozeta +
// bialy checkmark, stylistyka jak niebieski "verified" na Facebooku/X.
const VERIFIED_BADGE_SVG = `<svg viewBox="0 0 24 24">
  <polygon fill="var(--blue)" points="12,1 14.23,3.69 17.5,2.47 18.08,5.92 21.53,6.5 20.31,9.77 23,12 20.31,14.23 21.53,17.5 18.08,18.08 17.5,21.53 14.23,20.31 12,23 9.77,20.31 6.5,21.53 5.92,18.08 2.47,17.5 3.69,14.23 1,12 3.69,9.77 2.47,6.5 5.92,5.92 6.5,2.47 9.77,3.69"/>
  <polyline points="7.5,12.2 10.3,15.3 16.8,7.8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// ta sama rozeta na zolto = profile sprawdzil Claude; szare kolko = sprawdzal i nie ma pewnosci
const CHECK_BADGES = {
  claude: ["Sprawdzone przez Claude", VERIFIED_BADGE_SVG.replace("var(--blue)", "#f5b921").replace('stroke="#fff"', 'stroke="#2b1f00"')],
  niepewne: ["Claude nie ma pewności, czy to ich profil. Kliknij i sprawdź", `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#1b1d24" stroke="#a3a8b4" stroke-width="4"/></svg>`],
};

// linki do profili z notatek scrapera ("FB: https://... | IG: https://...") -> { facebook: url, ... }
function profileLinks(lead) {
  const out = {};
  for (const url of String(lead.research_notes || "").match(/https?:\/\/[^\s|)"]+/g) || []) {
    const t = { "instagram.com": "instagram", "facebook.com": "facebook", "booksy.com": "booksy", "youtube.com": "youtube", "tiktok.com": "tiktok" }[
      (/([a-z]+\.com)(?:\/|$)/i.exec(url.split("?")[0]) || [])[1]?.toLowerCase()
    ];
    if (t && !out[t]) out[t] = url.replace(/[.,;]+$/, "");
  }
  return out;
}

function platformBadge(m, t) {
  return `<span class="platform-badge" style="background:${m.color}" title="${m.name}">${PLATFORM_ICONS[t] || m.label}</span>`;
}

// ---------- tagi platform (IG/FB/Booksy/YT) - popover z checkboxami (.tags-popover),
// wspolne dla niche.js (kolumna Social) i script.js (panel boczny scheme rozmowy).
// `metaData` = obiekt z /api/meta (platformTags/platformMeta) - kazda strona ma swoja
// zmienna `meta`/`panelMeta`, wiec przekazywana jawnie zamiast domykania globala.
function tagsTriggerContent(lead, metaData) {
  const active = metaData.platformTags.filter((t) => lead[`tag_${t}`]);
  const [title, svg] = lead.social_verified ? ["Ręcznie zweryfikowane", VERIFIED_BADGE_SVG] : CHECK_BADGES[lead.social_check] || [];
  const verified = svg ? `<span class="verified-badge" title="${title}">${svg}</span>` : "";
  if (!active.length) return `<span class="plus">+</span>${verified}`;
  return active.map((t) => platformBadge(metaData.platformMeta[t], t)).join("") + verified;
}

function tagsMenuContent(lead, metaData) {
  return metaData.platformTags
    .map((t) => {
      const m = metaData.platformMeta[t];
      return `
      <label class="tags-option">
        <input type="checkbox" data-tag-field="tag_${t}" ${lead[`tag_${t}`] ? "checked" : ""}>
        <span class="check">✓</span>
        ${platformBadge(m, t)}
        ${m.name}
      </label>`;
    })
    .join("");
}

// ---------- aplikacje i tlo (na kazdej stronie) ----------
// Ekrany aplikacji. Wartosci i nazwy musza sie zgadzac z APPS w server/constants.js (pilnuje tego
// server/apps.test.js) - tu sa na sztywno, zeby pasek na gorze byl od razu, bez czekania na serwer.
const APP_VIEWS = [
  { value: "coldcall", label: "Cold Call", href: "/coldcall.html", icon: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>', pages: ["/coldcall.html", "/niche.html", "/script.html"] },
  { value: "nfc", label: "Karty NFC", href: "/mapa.html", icon: '<rect x="2.5" y="5" width="12" height="14" rx="2"/><path d="M17.5 9a4.5 4.5 0 0 1 0 6M20.3 6.5a8.5 8.5 0 0 1 0 11"/>', pages: ["/mapa.html", "/reviews.html"], tabs: [["/mapa.html", "Mapa"], ["/reviews.html", "Karty"]] },
  { value: "restauracje", label: "Restauracje", href: "/restauracje.html", icon: '<path d="M7 3v7a2.5 2.5 0 0 1-5 0V3M4.5 3v18M20 14V3c-3 1-4.5 4-4.5 8v3zM20 14v7"/>', pages: ["/restauracje.html"] },
];
const pageApp = APP_VIEWS.find((a) => a.pages.includes(location.pathname)) || null;

// Na stronach wspolnych (Start, Kasa, Klienci, Statystyki) pasek jest filtrem i pamieta wybor.
function currentApp() {
  if (pageApp) return pageApp.value;
  try {
    const v = localStorage.getItem("app-view");
    return APP_VIEWS.some((a) => a.value === v) ? v : "all";
  } catch {
    return "all";
  }
}
function setCurrentApp(value) {
  try {
    localStorage.setItem("app-view", value);
  } catch {}
  document.documentElement.dataset.app = value;
  document.dispatchEvent(new CustomEvent("appchange", { detail: value }));
}
// Zakladki wewnatrz strony (Kasa, Klienci): sekcje [data-tab-panel], wybor w adresie (#rachunki)
function pageTabs(el, tabs, onChange) {
  const fromHash = () => (tabs.some(([k]) => `#${k}` === location.hash) ? location.hash.slice(1) : tabs[0][0]);
  const badges = {};
  const render = () => {
    const cur = fromHash();
    el.innerHTML = tabs
      .map(([k, label]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === cur}">${label}${badges[k] ? `<span class="tab-badge">${badges[k]}</span>` : ""}</button>`)
      .join("");
    for (const p of document.querySelectorAll("[data-tab-panel]")) p.hidden = p.dataset.tabPanel !== cur;
    onChange?.(cur);
  };
  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    history.replaceState(null, "", `#${btn.dataset.tab}`);
    render();
  });
  window.addEventListener("hashchange", render);
  render();
  return {
    badge(key, n) {
      badges[key] = n;
      render();
    },
  };
}

const appLabel = (value) => APP_VIEWS.find((a) => a.value === value)?.label || "Inne";
const appChip = (value) => `<span class="app-chip app-chip--${escapeHtml(value)}">${escapeHtml(appLabel(value))}</span>`;

// Tlo strony: czern z delikatnym rysunkiem, do wyboru w profilu (zapamietane w tej przegladarce).
// Celowo nieruchome - pod tabela na kilkaset wierszy ruch to tylko grzanie laptopa.
// [klucz = plik img/tla/<klucz>.svg, nazwa, rozmiar kafelka]. Bez rozmiaru: rysunek na caly ekran.
// Plik jest maska, a kolor daje CSS, wiec rysunek zmienia barwe razem z aplikacja.
const BACKGROUNDS = [
  ["warstwice", "Warstwice"],
  ["gory", "Góry"],
  ["nurt", "Nurt"],
  ["sloje", "Słoje drewna"],
  ["radio", "Fale radiowe"],
  ["gwiazdy", "Gwiazdy"],
  ["konstelacje", "Konstelacje"],
  ["orbity", "Orbity"],
  ["okregi", "Kręgi"],
  ["obwody", "Obwody"],
  ["deszcz", "Deszcz"],
  ["fale", "Fale", "80px 26px"],
  ["luski", "Łuski", "48px 48px"],
  ["plaster", "Plaster miodu", "51.96px 90px"],
  ["kostki", "Kostki", "51.96px 90px"],
  ["trojkaty", "Trójkąty", "60px 103.92px"],
  ["jodelka", "Jodełka", "44px 22px"],
  ["prazki", "Prążki", "24px 24px"],
  ["cegly", "Cegły", "64px 44px"],
  ["siatka", "Siatka", "48px 48px"],
  ["papier", "Papier", "100px 100px"],
  ["plusy", "Plusiki", "44px 44px"],
  ["kropki", "Kropki", "26px 26px"],
  // te trzy rysuje sam CSS
  ["zorza", "Zorza"],
  ["zachod", "Zachód"],
  ["czarne", "Czarne"],
];
const backgroundStyle = ([key, , size], full = "cover") => `--bg-img:url(/img/tla/${key}.svg);--bg-size:${size || full};--bg-pos:${size ? "center top" : "center"}`;
function currentBackground() {
  try {
    const v = localStorage.getItem("app-bg");
    return BACKGROUNDS.some(([k]) => k === v) ? v : "warstwice";
  } catch {
    return "warstwice";
  }
}
function setBackground(value) {
  try {
    localStorage.setItem("app-bg", value);
  } catch {}
  showBackground(value);
}
function showBackground(value) {
  const root = document.documentElement;
  root.dataset.bg = value;
  for (const rule of backgroundStyle(BACKGROUNDS.find(([k]) => k === value)).split(";")) {
    const [name, ...rest] = rule.split(":");
    root.style.setProperty(name, rest.join(":"));
  }
}
if (!document.body.classList.contains("map-page") && location.pathname !== "/rachunek.html") {
  const el = document.createElement("div");
  el.className = "bg";
  el.setAttribute("aria-hidden", "true");
  document.body.prepend(el);
}
showBackground(currentBackground());
document.documentElement.dataset.app = currentApp();

// ---------- #12: kalendarzyk terminow Google Meet ----------
// Wspolny dla tabeli leadow (niche.js) i panelu na scheme rozmowy (script.js). Zastepuje
// systemowy <input type="datetime-local">, bo tamtego nie da sie pokolorowac - a caly sens
// jest w tym, zeby na czerwono bylo widac dni i godziny, w ktorych TA SAMA osoba ma juz
// umowione spotkanie. Dzieki temu nie da sie przypadkiem wcisnac dwoch Meetow na raz.
//
// "ta sama osoba" = caller wpisany na leadzie, a gdy go jeszcze nie ma - osoba zalogowana.
// Kalendarz Sylwestra i Nikodema sa niezalezne: piatek zajety u jednego nie blokuje drugiego.

let meetsCache = [];

async function loadMeets() {
  try {
    meetsCache = await api.get("/api/upcoming/meets");
  } catch {
    meetsCache = []; // bez listy kalendarz nadal dziala, tylko nic sie nie podswietli na czerwono
  }
}

// godziny do wyboru: 7:00-20:30 co pol godziny - zakres, w ktorym realnie umawiamy spotkania
const MEET_HOURS = (() => {
  const out = [];
  for (let minutes = 7 * 60; minutes <= 20 * 60 + 30; minutes += 30) {
    out.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  }
  return out;
})();

const MEET_WEEKDAYS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

// Spotkania TEJ osoby, bez leada, ktory wlasnie edytujemy - inaczej jego wlasny, juz zapisany
// termin swiecilby sie jako kolizja sam ze soba.
function meetsForCaller(caller, excludeLeadId) {
  return meetsCache.filter((m) => m.caller === caller && m.id !== Number(excludeLeadId));
}

let termPickerEl = null;

function closeTermPicker() {
  if (termPickerEl) termPickerEl.remove();
  termPickerEl = null;
}

// value: "YYYY-MM-DDTHH:mm" albo "" | onPick(nowaWartosc) - wolane tez z "" przy czyszczeniu
function openTermPicker({ anchor, value, caller, leadId, onPick }) {
  closeTermPicker();

  const busy = meetsForCaller(caller, leadId);
  const busyByDay = new Map(); // "YYYY-MM-DD" -> [{ time, company }]
  for (const m of busy) {
    const [day, time] = m.google_term.split("T");
    if (!busyByDay.has(day)) busyByDay.set(day, []);
    busyByDay.get(day).push({ time, company: m.company_name });
  }

  const selectedDay = value ? value.slice(0, 10) : "";
  const selectedTime = value ? value.slice(11, 16) : "";
  const start = selectedDay ? new Date(`${selectedDay}T00:00:00`) : new Date();
  const state = { year: start.getFullYear(), month: start.getMonth(), day: selectedDay };

  const pop = document.createElement("div");
  pop.className = "term-pop";
  document.body.appendChild(pop);
  termPickerEl = pop;

  function render() {
    const first = new Date(state.year, state.month, 1);
    const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
    // getDay(): 0 = niedziela, a nasza siatka zaczyna sie od poniedzialku
    const offset = (first.getDay() + 6) % 7;
    const todayIso = isoDay(new Date());

    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(`<span class="term-day empty"></span>`);
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = isoDay(new Date(state.year, state.month, d));
      const dayMeets = busyByDay.get(iso) || [];
      const classes = [
        "term-day",
        dayMeets.length ? "busy" : "",
        iso === state.day ? "selected" : "",
        iso === todayIso ? "today" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const title = dayMeets.length
        ? `${escapeHtml(caller)}: ${dayMeets.map((m) => `${m.time} ${m.company}`).join(", ")}`
        : "";
      cells.push(`<button type="button" class="${classes}" data-term-day="${iso}" title="${title}">${d}</button>`);
    }

    const dayMeets = state.day ? busyByDay.get(state.day) || [] : [];
    const takenAt = new Map(dayMeets.map((m) => [m.time, m.company]));
    const hours = state.day
      ? MEET_HOURS.map((h) => {
          const taken = takenAt.get(h);
          const classes = ["term-hour", taken ? "busy" : "", h === selectedTime && state.day === selectedDay ? "selected" : ""]
            .filter(Boolean)
            .join(" ");
          const title = taken ? `Zajęte: ${escapeHtml(taken)}` : "";
          return `<button type="button" class="${classes}" data-term-hour="${h}" title="${title}">${h}</button>`;
        }).join("")
      : `<div class="term-hint">Wybierz dzień, żeby zobaczyć godziny.</div>`;

    const monthLabel = first.toLocaleDateString("pl-PL", { month: "long", year: "numeric" });

    pop.innerHTML = `
      <div class="term-head">
        <button type="button" class="term-nav" data-term-nav="-1" title="Poprzedni miesiąc">‹</button>
        <span class="term-month">${monthLabel}</span>
        <button type="button" class="term-nav" data-term-nav="1" title="Następny miesiąc">›</button>
      </div>
      <div class="term-owner">Kalendarz: <b>${escapeHtml(caller || "—")}</b> · na czerwono zajęte</div>
      <div class="term-grid">
        ${MEET_WEEKDAYS.map((d) => `<span class="term-dow">${d}</span>`).join("")}
        ${cells.join("")}
      </div>
      <div class="term-hours">${hours}</div>
      ${typeof calSyncPickerHint === "function" ? calSyncPickerHint(caller) : ""}
      <div class="term-foot">
        <button type="button" class="btn" data-term-clear>Wyczyść termin</button>
        <button type="button" class="btn" data-term-close>Zamknij</button>
      </div>
    `;
    position();
  }

  // dymek pod polem, a gdy nie miesci sie na dole ekranu - nad nim; zawsze w granicach okna
  function position() {
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    const below = r.bottom + 6;
    pop.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
  }

  pop.addEventListener("click", (e) => {
    // Kazdy klik w kalendarzu przerysowuje jego wnetrze, wiec zanim zdarzenie dojdzie do
    // globalnego "klik poza zamyka", klikniety element juz nie istnieje w DOM - i dymek
    // zamykalby sie sam przy wyborze dnia. Stad zatrzymanie propagacji tutaj.
    e.stopPropagation();

    // "Polacz iCloud" z podpowiedzi pod godzinami (calendar-sync.js) - globalny listener nie
    // dostanie tego klikniecia przez stopPropagation powyzej, wiec otwieramy okno tutaj
    if (e.target.closest("[data-calsync-open]")) {
      closeTermPicker();
      if (typeof openCalSyncModal === "function") openCalSyncModal();
      return;
    }

    const nav = e.target.closest("[data-term-nav]");
    if (nav) {
      const delta = Number(nav.dataset.termNav);
      const moved = new Date(state.year, state.month + delta, 1);
      state.year = moved.getFullYear();
      state.month = moved.getMonth();
      return render();
    }

    const day = e.target.closest("[data-term-day]");
    if (day) {
      state.day = day.dataset.termDay;
      return render();
    }

    const hour = e.target.closest("[data-term-hour]");
    if (hour) {
      onPick(`${state.day}T${hour.dataset.termHour}`);
      return closeTermPicker();
    }

    if (e.target.closest("[data-term-clear]")) {
      onPick("");
      return closeTermPicker();
    }
    if (e.target.closest("[data-term-close]")) closeTermPicker();
  });

  render();
}

document.addEventListener("click", (e) => {
  if (termPickerEl && !termPickerEl.contains(e.target) && !e.target.closest("[data-term-open]")) closeTermPicker();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeTermPicker();
});
window.addEventListener("resize", closeTermPicker);

// etykieta na guziku otwierajacym kalendarz - dopoki nic nie wybrano pokazujemy sama ikonke
// (bez tekstu "-ustaw-"), zeby pusta kolumna nie krzyczala tekstem u kazdego leada na raz
function termLabel(value) {
  if (!value) return "📅";
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return `${d.toLocaleDateString("pl-PL", { day: "numeric", month: "short" })} · ${d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}`;
}

// ---------- #4: kalendarzyk "Kiedy oddzwonić" - ta sama stylistyka co kalendarz Google Meet
// (openTermPicker) powyzej, tylko bez godzin i bez kolizji per-dzwoniacy: to zwykla data
// oddzwonienia, nie konkretny termin spotkania. Wspolny dla niche.js i script.js.

let callbackPickerEl = null;

function closeCallbackPicker() {
  if (callbackPickerEl) callbackPickerEl.remove();
  callbackPickerEl = null;
}

// value: "YYYY-MM-DD" | "YYYY-MM-DDTHH:MM" | "" | onPick(nowaWartosc) - wolane tez z "" przy
// czyszczeniu. #8 - godzina opcjonalna: pole time w stopce; pusta = zapis samej daty (jak
// dotad), wypelniona = zapis "data T godzina". Wybor dnia tylko zaznacza, zatwierdza "Zapisz".
function openCallbackPicker({ anchor, value, onPick }) {
  closeCallbackPicker();

  const datePart = value ? value.slice(0, 10) : "";
  const timePart = value && value.length > 10 ? value.slice(11, 16) : "";
  const start = datePart ? new Date(`${datePart}T00:00:00`) : new Date();
  const state = { year: start.getFullYear(), month: start.getMonth(), day: datePart, time: timePart };

  const pop = document.createElement("div");
  pop.className = "term-pop";
  document.body.appendChild(pop);
  callbackPickerEl = pop;

  function render() {
    const first = new Date(state.year, state.month, 1);
    const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    const todayIso = isoDay(new Date());

    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(`<span class="term-day empty"></span>`);
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = isoDay(new Date(state.year, state.month, d));
      const classes = ["term-day", iso === state.day ? "selected" : "", iso === todayIso ? "today" : ""]
        .filter(Boolean)
        .join(" ");
      cells.push(`<button type="button" class="${classes}" data-callback-day="${iso}">${d}</button>`);
    }

    const monthLabel = first.toLocaleDateString("pl-PL", { month: "long", year: "numeric" });

    pop.innerHTML = `
      <div class="term-head">
        <button type="button" class="term-nav" data-callback-nav="-1" title="Poprzedni miesiąc">‹</button>
        <span class="term-month">${monthLabel}</span>
        <button type="button" class="term-nav" data-callback-nav="1" title="Następny miesiąc">›</button>
      </div>
      <div class="term-grid">
        ${MEET_WEEKDAYS.map((d) => `<span class="term-dow">${d}</span>`).join("")}
        ${cells.join("")}
      </div>
      <label class="term-time-row">
        <span>Godzina <span class="term-time-hint">(opcjonalnie)</span></span>
        <input type="time" class="term-time-input" data-callback-time value="${state.time}">
      </label>
      <div class="term-foot">
        <button type="button" class="btn" data-callback-clear>Wyczyść</button>
        <button type="button" class="btn" data-callback-close>Zamknij</button>
        <button type="button" class="btn primary" data-callback-save ${state.day ? "" : "disabled"}>Zapisz</button>
      </div>
    `;
    position();
  }

  // dymek pod polem, a gdy nie miesci sie na dole ekranu - nad nim; zawsze w granicach okna
  function position() {
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    const below = r.bottom + 6;
    pop.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
  }

  // zmiana pola godziny nie przerysowuje kalendarza (tylko zapisuje do stanu), zeby wpisywana
  // wartosc nie znikala przy nawigacji miesiacami / wyborze dnia
  pop.addEventListener("input", (e) => {
    const t = e.target.closest("[data-callback-time]");
    if (t) state.time = t.value;
  });

  pop.addEventListener("click", (e) => {
    e.stopPropagation(); // patrz ten sam komentarz w openTermPicker powyzej

    const nav = e.target.closest("[data-callback-nav]");
    if (nav) {
      const delta = Number(nav.dataset.callbackNav);
      const moved = new Date(state.year, state.month + delta, 1);
      state.year = moved.getFullYear();
      state.month = moved.getMonth();
      return render();
    }

    const day = e.target.closest("[data-callback-day]");
    if (day) {
      state.day = day.dataset.callbackDay; // tylko zaznacz - zatwierdza "Zapisz" (bo godzina opcjonalna)
      return render();
    }

    if (e.target.closest("[data-callback-save]")) {
      if (!state.day) return;
      onPick(state.time ? `${state.day}T${state.time}` : state.day);
      return closeCallbackPicker();
    }

    if (e.target.closest("[data-callback-clear]")) {
      onPick("");
      return closeCallbackPicker();
    }
    if (e.target.closest("[data-callback-close]")) closeCallbackPicker();
  });

  render();
}

document.addEventListener("click", (e) => {
  if (callbackPickerEl && !callbackPickerEl.contains(e.target) && !e.target.closest("[data-callback-open]")) closeCallbackPicker();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCallbackPicker();
});
window.addEventListener("resize", closeCallbackPicker);

// etykieta na guziku. #8 - godzina jest OPCJONALNA: callback_when to "YYYY-MM-DD" (sama data,
// jak dotychczas) albo "YYYY-MM-DDTHH:MM" gdy ustawiono też godzinę. Z godziną pokazujemy
// pełne "DD.MM.YYYY, HH:MM", bez - krótką datę jak wcześniej.
function callbackLabel(value) {
  if (!value) return "📅";
  const hasTime = value.length > 10 && value.includes("T");
  const d = new Date(hasTime ? value : `${value}T00:00:00`);
  if (isNaN(d.getTime())) return value;
  if (!hasTime) return d.toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}
