// "Szukaj leada" na kazdej stronie: ktos dzwoni, wpisujesz numer albo nazwe i od razu widac, kto to,
// co ostatnio ustaliliscie i kiedy mieliscie sie odezwac. Szuka w leadach, klientach i firmach z mapy
// (server/search.js). Plik musi byc wczytany przed auth-widget.js, bo ten wstawia pod paskiem przelacznik.

function searchItemHtml(r, active) {
  const soon = r.google_term ? `Meet ${callbackLabel(r.google_term)}` : r.callback_when ? `Oddzwonić ${callbackLabel(r.callback_when)}` : "";
  const last = r.called_at ? `${r.caller || "Ostatnio"}: ${callbackLabel(r.called_at.slice(0, 10))}` : r.caller || "";
  return `
    <a class="sr-item${active ? " active" : ""}" href="${escapeHtml(r.href)}">
      <span class="sr-top"><span class="sr-company">${escapeHtml(r.company_name || "—")}</span>${r.status ? `<span class="sr-status" style="--dot:${r.status.color}">${escapeHtml(r.status.label)}</span>` : ""}</span>
      <span class="sr-meta">${[r.phone || "brak numeru", r.owner_name, r.city, r.niche_name].filter(Boolean).map(escapeHtml).join(" · ")}</span>
      ${soon || last ? `<span class="sr-when">${soon ? `<b>${escapeHtml(soon)}</b>` : ""}${last ? `<span>${escapeHtml(last)}</span>` : ""}</span>` : ""}
      ${r.note ? `<span class="sr-note">${escapeHtml(r.note)}</span>` : ""}
    </a>`;
}

// onType: dodatkowa robota przy kazdej zmianie tekstu (w niszy filtruje tabele)
function leadSearch(input, onType) {
  const wrap = input.closest(".search-wrap");
  const clear = wrap.querySelector(".search-clear");
  const box = wrap.querySelector(".sticky-search-results");
  let items = [];
  let active = -1;
  let seq = 0; // odrzuca odpowiedzi na starsze, wolniejsze zapytania
  let timer;

  const close = () => {
    seq++;
    clearTimeout(timer);
    box.classList.add("hidden");
    items = [];
    active = -1;
  };
  const render = () => {
    const unknown = /^[\d\s+()-]+$/.test(input.value) ? "Nie mamy tego numeru. To ktoś nowy." : "Brak wyników";
    box.innerHTML = items.length ? items.map((r, i) => searchItemHtml(r, i === active)).join("") : `<div class="sr-empty">${unknown}</div>`;
    box.classList.remove("hidden");
    box.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  };
  const type = () => {
    const q = input.value.trim();
    clear.classList.toggle("hidden", !input.value);
    onType?.(input.value);
    close();
    if (q.length < 2) return;
    const mine = seq;
    timer = setTimeout(async () => {
      const rows = await api.get(`/api/leads/search?q=${encodeURIComponent(q)}`).catch(() => null);
      if (!rows || mine !== seq) return;
      items = rows;
      render();
    }, 180);
  };

  input.addEventListener("input", type);
  input.addEventListener("focus", () => box.classList.contains("hidden") && input.value.trim().length > 1 && type());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      close();
      input.blur();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
      e.preventDefault();
      active = e.key === "ArrowDown" ? (active + 1) % items.length : (Math.max(active, 0) - 1 + items.length) % items.length;
      render();
    } else if (e.key === "Enter" && items.length) {
      e.preventDefault();
      location.href = items[Math.max(active, 0)].href;
    }
  });
  clear.addEventListener("click", () => {
    input.value = "";
    type();
    input.focus();
  });
  document.addEventListener("click", (e) => !wrap.contains(e.target) && close());
}

// Mapa ma wlasne pole (mapa.js), a reszta stron dostaje pasek tuz pod profilem
(() => {
  const topbar = document.querySelector(".topbar, .script-topbar");
  if (!topbar) return;
  topbar.insertAdjacentHTML(
    "afterend",
    `<div class="sticky-search-bar" id="global-search-bar">
      <div class="search-wrap">
        <input type="text" id="global-search" class="search-input" placeholder="🔍 Szukaj leada lub numeru" aria-label="Szukaj leada, klienta albo numeru" autocomplete="off">
        <button type="button" class="search-clear hidden" title="Wyczyść szukanie">✕</button>
        <div class="sticky-search-results hidden"></div>
      </div>
    </div>`
  );
  leadSearch(document.getElementById("global-search"));
})();
