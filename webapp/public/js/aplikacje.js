// Aplikacje: kafelek na kazda aplikacje z zywymi liczbami + skroty do paneli klientow i narzedzi.
// Nowa aplikacja: wpis w APPS (server/constants.js), w APP_VIEWS (api.js) i kafelek w TILES.

const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

const TILES = {
  coldcall: {
    icon: '<path d="M5 3.5h3.2l1.6 4.2-2.1 1.6a13 13 0 0 0 7 7l1.6-2.1 4.2 1.6V19a2 2 0 0 1-2.2 2A17.5 17.5 0 0 1 3 5.7a2 2 0 0 1 2-2.2z"/>',
    about: "Nisze, leady i schemat rozmowy",
    facts: ({ stats, niches }) => [
      [stats.todo, "do zadzwonienia"],
      [`${stats.calledToday}/${stats.dailyGoal}`, "dzisiaj"],
      [niches.length, plural(niches.length, "nisza", "nisze", "nisz")],
      [stats.finance.byApp.coldcall.clients, plural(stats.finance.byApp.coldcall.clients, "klient", "klientów", "klientów")],
    ],
  },
  nfc: {
    icon: '<path d="M6 8.5a8 8 0 0 1 0 7M10 6a13 13 0 0 1 0 12M14 3.5a18 18 0 0 1 0 17"/>',
    about: "Mapa do obchodu i lista kart ze skanami",
    facts: ({ nfc }) => [
      [`${nfc.done}/${nfc.points}`, "obejrzanych firm"],
      [nfc.toProgram.length, plural(nfc.toProgram.length, "karta do zrobienia", "karty do zrobienia", "kart do zrobienia")],
      [nfc.cards, plural(nfc.cards, "karta w systemie", "karty w systemie", "kart w systemie")],
      [nfc.scans, plural(nfc.scans, "skan", "skany", "skanów")],
    ],
  },
  restauracje: {
    icon: APP_VIEWS.find((a) => a.value === "restauracje").icon,
    about: "Lokale z rezerwacją stolików online",
    facts: ({ restaurants: r }) => {
      const count = (...st) => r.items.filter((x) => st.includes(x.status)).length;
      return [
        [count("dziala"), "działa"],
        [count("rozmowa", "przygotowanie"), "w toku"],
        [count("pokaz"), "do pokazania"],
      ];
    },
  },
};

const TOOLS = [
  // Kuma stoi na tym samym serwerze co appka, tylko na innym porcie - dziala z sieci domowej i Tailscale
  { title: "Uptime Kuma", about: "Stróż stron. Co chwilę sprawdza, czy strony klientów się otwierają. Zielone: działa, czerwone: leży.", href: `http://${location.hostname}:3001` },
  { title: "Cloudflare", about: "Tu stoją strony klientów i tu są podpięte ich domeny. Zaglądasz, gdy podpinamy nową domenę albo strona nie działa.", href: "https://dash.cloudflare.com" },
  { title: "GitHub", about: "Magazyn z plikami stron i tej apki. Pamięta każdą zmianę, więc zawsze da się wrócić do starej wersji.", href: "https://github.com/srokea/aiwebsites" },
];

function tileHtml(a, data) {
  const t = TILES[a.value];
  const links = (a.tabs || []).map(([href, label]) => `<a class="btn${href === a.href ? " primary" : ""}" href="${href}">${label}</a>`).join("");
  return `
    <article class="app-tile app-tile--${a.value}">
      <a class="app-tile-main" href="${a.href}">
        <span class="app-tile-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.icon}</svg></span>
        <span class="app-tile-title">${escapeHtml(a.label)}</span>
        <span class="app-tile-about">${t.about}</span>
      </a>
      <div class="app-tile-facts">${t.facts(data).map(([num, lbl]) => `<div><b>${num}</b><span>${lbl}</span></div>`).join("")}</div>
      <div class="app-tile-actions">${links || `<a class="btn primary" href="${a.href}">Otwórz</a>`}</div>
    </article>`;
}

const linkTile = (l) => `
  <a class="link-tile" href="${escapeHtml(l.href)}" target="_blank" rel="noopener">
    <span class="link-tile-title">${escapeHtml(l.title)} <span aria-hidden="true">↗</span></span>
    <span class="link-tile-about">${escapeHtml(l.about)}</span>
  </a>`;

(async () => {
  document.getElementById("tools").innerHTML = TOOLS.map(linkTile).join("");
  pingOnlinePresence();
  try {
    const [stats, niches, nfc, baza, restaurants] = await Promise.all([api.get("/api/stats"), api.get("/api/niches"), api.get("/api/nfc"), api.get("/api/baza"), api.get("/api/restaurants")]);
    document.getElementById("app-tiles").innerHTML = APP_VIEWS.map((a) => tileHtml(a, { stats, niches, nfc, restaurants })).join("");
    document.getElementById("client-panels").innerHTML = baza.sites
      .filter((s) => s.panel)
      .map((s) => linkTile({ title: s.name, about: `${s.niche}. Tu klient sam zmienia swoją stronę.`, href: s.panel }))
      .join("");
  } catch (err) {
    document.getElementById("app-tiles").innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`;
  }
})();
