// Czat z Claude w prawym dolnym rogu (dokleja go auth-widget.js na kazdej stronie z menu).
// Serwer: routes/assistant.js. Rozmowa jest wspolna, a kazdy pisze ze swojego konta Claude.
(() => {
  const SPARK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">${Array.from({ length: 11 }, (_, i) => {
    const a = (i * 2 * Math.PI) / 11 - 0.2;
    const r = i % 2 ? 8.6 : 10.2;
    return `<path d="M${(12 + 2.6 * Math.cos(a)).toFixed(1)} ${(12 + 2.6 * Math.sin(a)).toFixed(1)}L${(12 + r * Math.cos(a)).toFixed(1)} ${(12 + r * Math.sin(a)).toFixed(1)}"/>`;
  }).join("")}</svg>`;
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    memory: svg('<path d="M6 3h12v18l-6-4.5L6 21z"/>'),
    fresh: svg('<path d="M12 5v14M5 12h14"/>'),
    close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
    send: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
    stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
  };
  // szybkie pytania: pierwsze zalezy od strony, na ktorej ktos jest
  const PAGE_CHIP = {
    "/klient.html": "Co wiemy o tym kliencie?",
    "/kasa.html": "Kto jeszcze nie zapłacił?",
    "/klienci.html": "Komu kończy się umowa?",
    "/statystyki.html": "Jak nam idzie w tym miesiącu?",
    "/mapa.html": "Gdzie warto wrócić z kartami?",
    "/reviews.html": "Jakie karty są do zrobienia?",
    "/aplikacje.html": "Do czego jest Cloudflare i GitHub?",
    "/baza.html": "Gdzie w apce co znajdę?",
  };
  const chips = () => [...new Set([PAGE_CHIP[location.pathname], "Co mam teraz zrobić?", "Podsumuj mój dzień", "Komu dziś oddzwonić?"].filter(Boolean))].slice(0, 4);

  const root = document.createElement("div");
  root.className = "claude";
  root.innerHTML = `
    <section class="claude-win" role="dialog" aria-label="Rozmowa z Claude" hidden>
      <header>
        <span class="claude-mark">${SPARK}</span><h2>Claude</h2>
        <button type="button" data-do="memory" title="Streszczenie i konto">${ICONS.memory}</button>
        <button type="button" data-do="reset" title="Nowa rozmowa">${ICONS.fresh}</button>
        <button type="button" data-do="close" title="Zamknij">${ICONS.close}</button>
      </header>
      <div class="claude-body" aria-live="polite"></div>
      <div class="claude-chips"></div>
      <form class="claude-form">
        <textarea rows="1" maxlength="4000" placeholder="Napisz do Claude" aria-label="Wiadomość"></textarea>
        <button type="submit" title="Wyślij">${ICONS.send}</button>
      </form>
    </section>
    <div class="claude-hint" hidden><button type="button" class="claude-hint-text"></button><button type="button" class="claude-hint-x" title="Schowaj podpowiedź">${ICONS.close}</button></div>
    <button type="button" class="claude-open" title="Zapytaj Claude" aria-expanded="false">${SPARK}</button>`;
  document.body.append(root);
  const $ = (sel) => root.querySelector(sel);
  const win = $(".claude-win"), body = $(".claude-body"), chipsEl = $(".claude-chips"), form = $(".claude-form"), input = $("textarea"), openBtn = $(".claude-open"), hintEl = $(".claude-hint");

  let state = null; // odpowiedz GET /api/assistant
  let view = "chat"; // chat | memory | connect
  let busy = false; // Claude komus odpowiada (mnie albo drugiej osobie)
  let sending = false; // odpowiedz leci wlasnie do tego okienka
  let poll = null;

  // ---------- tekst odpowiedzi ----------
  // Najpierw escape calosci, dopiero potem znaczniki. Linki tylko do apki i https.
  function inline(text) {
    return escapeHtml(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((\/(?!\/)[^\s)"<]*|https:\/\/[^\s)"<]+)\)/g, (_, label, href) => `<a href="${href}"${href.startsWith("/") ? "" : ' target="_blank" rel="noopener"'}>${label}</a>`);
  }
  function format(text) {
    const out = [];
    let list = null;
    const endList = () => {
      if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${x}</li>`).join("")}</${list.tag}>`);
      list = null;
    };
    for (const raw of String(text).split("\n")) {
      const line = raw.trim();
      const li = /^(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
      if (li) {
        const tag = li[1] ? "ol" : "ul";
        if (list && list.tag !== tag) endList();
        list ??= { tag, items: [] };
        list.items.push(inline(li[2]));
        continue;
      }
      if (!line) continue; // odstep miedzy punktami nie konczy listy
      endList();
      const head = /^#{1,4}\s+(.*)$/.exec(line);
      out.push(head ? `<p><strong>${inline(head[1])}</strong></p>` : `<p>${inline(line)}</p>`);
    }
    endList();
    return out.join("");
  }

  // ---------- widoki ----------
  const bubble = (role, html) => {
    const el = document.createElement("div");
    el.className = `claude-msg is-${role}`;
    el.innerHTML = html;
    body.append(el);
    return el;
  };
  const nearEnd = () => body.scrollHeight - body.scrollTop - body.clientHeight < 80;
  const toEnd = () => (body.scrollTop = body.scrollHeight);

  // Wspolna rozmowa: otwarte okienko samo dociaga to, co napisala druga osoba
  const signature = () => JSON.stringify([state?.connected, state?.installed, state?.busy, state?.summary, state?.messages.map((m) => m.id)]);
  function watch() {
    clearTimeout(poll);
    if (win.hidden) return;
    poll = setTimeout(async () => {
      if (!sending && !document.hidden) {
        const before = signature();
        await refresh(true);
        if (!sending && !win.hidden && signature() !== before) render(nearEnd());
      }
      watch();
    }, busy ? 1500 : 4000);
  }

  function setBusy(on) {
    busy = on;
    const btn = form.querySelector("button");
    btn.innerHTML = on ? ICONS.stop : ICONS.send;
    btn.title = on ? "Przerwij" : "Wyślij";
    chipsEl.hidden = on || view !== "chat";
  }

  function render(follow = true) {
    if (!state) return (body.innerHTML = `<p class="claude-info">Wczytuję…</p>`);
    if (!state.connected || !state.installed) view = "connect";
    else if (view === "connect") view = "chat";
    form.hidden = view !== "chat";
    root.querySelector('[data-do="reset"]').hidden = view === "connect";
    root.querySelector('[data-do="memory"]').hidden = view === "connect";
    root.querySelector('[data-do="memory"]').setAttribute("aria-pressed", String(view === "memory"));
    if (view === "connect") renderConnect();
    else if (view === "memory") renderMemory();
    else renderChat(follow);
    setBusy(Boolean(state.busy));
  }

  function renderChat(follow) {
    const top = body.scrollTop;
    body.innerHTML = "";
    if (!state.messages.length) {
      bubble("intro", `${state.hint ? `<p><strong>${escapeHtml(state.hint.text)}</strong></p>` : `<p><strong>Cześć! Na dziś nic nie goni, dobra pora podzwonić.</strong></p>`}<p>Widzę firmy, notatki, terminy, klientów i Kasę. Niczego w nich nie zmieniam. Mogę za to zapisać pomysł do Bazy.</p><p>To wspólny czat: Sylwester i Nikodem widzą to samo.</p>`);
    }
    for (const m of state.messages) {
      if (m.role === "assistant") bubble("assistant", format(m.text));
      else if (m.mine) bubble("user", `<p>${escapeHtml(m.text)}</p>`);
      else bubble("user is-other", `<small>${escapeHtml(m.author)}</small><p>${escapeHtml(m.text)}</p>`);
    }
    chipsEl.innerHTML = chips().map((c) => `<button type="button">${escapeHtml(c)}</button>`).join("");
    // odpowiedz dla drugiej osoby albo zaczeta na innej stronie: watch() dociagnie ja, gdy bedzie gotowa
    if (state.busy) bubble("assistant", `<p class="claude-status">Odpowiadam (pyta ${escapeHtml(state.busy)})…</p>`);
    if (follow) toEnd();
    else body.scrollTop = top;
  }

  function renderMemory() {
    body.innerHTML = `
      <h3>Co było wcześniej</h3>
      ${state.summary ? format(state.summary) : `<p class="claude-info">Na razie pamiętam całą rozmowę słowo w słowo. Gdy zrobi się długa, starszą część skrócę do kilku punktów i pokażę je tutaj.</p>`}
      <h3>Konto Claude</h3>
      <p class="claude-info">Rozmowa jest wspólna, ale Twoje pytania idą z limitu Twojego konta.</p>
      <p><button type="button" class="btn" data-do="logout">Wyloguj moje konto</button> <button type="button" class="btn" data-do="chat">Wróć do rozmowy</button></p>`;
    body.scrollTop = 0;
  }

  function renderConnect() {
    if (!state.installed) {
      body.innerHTML = `<h3>Jeszcze chwila</h3><p class="claude-info">Na tym serwerze nie ma programu Claude Code, więc czat nie odpowie. Zainstaluje się sam przy najbliższej aktualizacji apki na serwerze.</p>`;
      return;
    }
    body.innerHTML = `
      <h3>Zaloguj się do Claude</h3>
      <p class="claude-info">Robisz to raz. Czat korzysta z Twojej subskrypcji, nic nie dopłacasz.</p>
      <ol class="claude-login">
        <li>
          <strong>Zaloguj się na swoje konto</strong>
          <button type="button" class="claude-go" data-do="login">Otwórz stronę Claude ${svg('<path d="M7 17 17 7M9 7h8v8"/>')}</button>
          <p class="claude-info claude-link" hidden></p>
        </li>
        <li>
          <strong>Wklej kod, który tam dostaniesz</strong>
          <form class="claude-code"><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Kod ze strony" aria-label="Kod ze strony Claude"><button type="submit">Połącz</button></form>
          <p class="claude-error" role="alert" hidden></p>
        </li>
      </ol>
      <p class="claude-info">Rozmowa jest wspólna, ale każdy loguje się na własne konto. Kod dostaje od razu Claude Code na serwerze, apka go nie zapisuje. PESEL, numer dowodu, konta i adres nie trafiają do Claude.</p>`;
  }

  function loginError(message) {
    const err = body.querySelector(".claude-login .claude-error");
    if (!err) return;
    err.textContent = message;
    err.hidden = !message;
  }

  async function openLogin(btn) {
    loginError("");
    // karta musi powstac w chwili klikniecia, inaczej przegladarka ja zablokuje; adres dochodzi za moment
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    btn.disabled = true;
    try {
      const { url } = await api.post("/api/assistant/login", {});
      if (tab) tab.location = url;
      const link = body.querySelector(".claude-link");
      if (link) {
        link.innerHTML = `Strona się nie otworzyła? <a href="${escapeHtml(url)}" target="_blank" rel="noopener">Otwórz ją tutaj</a>`;
        link.hidden = false;
      }
      body.querySelector(".claude-code input")?.focus({ preventScroll: true });
    } catch (err) {
      tab?.close();
      loginError(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const field = e.target.querySelector("input"), btn = e.target.querySelector("button");
    if (!field.value.trim() || btn.disabled) return;
    loginError("");
    btn.disabled = true;
    btn.textContent = "Łączę…";
    try {
      await api.post("/api/assistant/login/code", { code: field.value });
      await refresh();
      render();
      input.focus({ preventScroll: true });
    } catch (err) {
      field.value = "";
      loginError(err.message);
      btn.disabled = false;
      btn.textContent = "Połącz";
    }
  });

  // ---------- rozmowa ----------
  async function refresh(quiet) {
    try {
      state = await api.get("/api/assistant");
    } catch (err) {
      if (quiet) return; // chwilowy brak sieci nie kasuje rozmowy z ekranu
      body.innerHTML = `<p class="claude-info">Nie udało się wczytać rozmowy: ${escapeHtml(err.message)}</p>`;
    }
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy || !state?.connected) return;
    view = "chat";
    body.querySelector(".is-intro")?.remove();
    bubble("user", `<p>${escapeHtml(text)}</p>`);
    const reply = bubble("assistant", `<p class="claude-status">Myślę…</p>`);
    let full = "";
    let status = "Myślę…";
    const draw = () => {
      const follow = nearEnd();
      reply.innerHTML = format(full) + (status ? `<p class="claude-status">${escapeHtml(status)}</p>` : "");
      if (follow) toEnd();
    };
    const failed = (message, code) => {
      status = "";
      draw();
      reply.insertAdjacentHTML("beforeend", `<p class="claude-error">${escapeHtml(message)}${code === "auth" ? ` <button type="button" data-do="chat">Pokaż, jak się zalogować</button>` : ""}</p>`);
      toEnd();
    };
    sending = true;
    setBusy(true);
    toEnd();
    try {
      const res = await fetch("/api/assistant/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, page: location.pathname + location.search }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        failed(err.error || "Coś poszło nie tak. Spróbuj jeszcze raz.", err.code);
        if (!input.value) input.value = text; // nie kazemy pisac drugi raz
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let ended = false;
      let usedTools = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop();
        for (const line of lines.filter(Boolean)) {
          const e = JSON.parse(line);
          if (e.type === "delta") {
            full += e.text;
            status = "";
          } else if (e.type === "tool") {
            usedTools = true;
            status = `${e.label}…`;
          }
          else if (e.type === "done") {
            ended = true;
            full = e.message.text;
            status = "";
          } else if (e.type === "error") {
            ended = true;
            failed(e.error, e.code);
            continue;
          }
          if (e.type !== "ping") draw();
        }
      }
      // Claude mogl cos zapisac: dzwonek i strona pod spodem maja to od razu pokazac
      if (usedTools) document.dispatchEvent(new Event("mmates:zmiana"));
      if (!ended) failed("Połączenie się urwało. Odpowiedź może jeszcze dojść, otwórz czat za chwilę.");
    } catch {
      failed("Brak połączenia z apką. Spróbuj jeszcze raz.");
    } finally {
      await refresh(true); // bez rysowania od nowa, zeby komunikat o bledzie nie zniknal
      sending = false;
      setBusy(Boolean(state.busy));
      if (!root.contains(document.activeElement) || matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
    }
  }

  // ---------- otwieranie ----------
  const small = matchMedia("(max-width: 760px)");
  async function toggle(open) {
    win.hidden = !open;
    root.classList.toggle("is-open", open);
    openBtn.setAttribute("aria-expanded", String(open));
    // na komputerze okienko zostaje otwarte po przejsciu na inna strone
    sessionStorage.setItem("claude-open", open && !small.matches ? "1" : "");
    if (!open) return clearTimeout(poll);
    hideHint();
    watch();
    if (sending) return;
    render();
    await refresh();
    if (state) render();
    if (!form.hidden && matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
  }

  // Podpowiedz: raz dziennie dymek na kilkanascie sekund, potem juz tylko kropka na ikonie
  const hintKey = () => `${new Date().toDateString()}|${state.hint?.text}`;
  function hideHint() {
    hintEl.hidden = true;
    openBtn.classList.remove("has-hint");
    if (state?.hint) localStorage.setItem("claude-hint", hintKey());
  }
  function showHint() {
    if (!state?.hint || !win.hidden) return;
    const seen = localStorage.getItem("claude-hint") || "";
    if (seen === hintKey()) return;
    openBtn.classList.add("has-hint");
    if (seen.startsWith(new Date().toDateString())) return;
    $(".claude-hint-text").innerHTML = `${escapeHtml(state.hint.text)} <b>${escapeHtml(state.hint.cta)}</b>`;
    hintEl.hidden = false;
    localStorage.setItem("claude-hint", `${new Date().toDateString()}|`);
    setTimeout(() => (hintEl.hidden = true), 14000);
  }

  openBtn.addEventListener("click", () => toggle(win.hidden));
  // pytanie z podpowiedzi albo z przycisku na stronie; bez zalogowania pokaze sie najpierw logowanie
  async function ask(prompt) {
    await toggle(true);
    if (state?.connected && !busy) send(prompt);
  }
  hintEl.addEventListener("click", (e) => (e.target.closest(".claude-hint-x") ? hideHint() : ask(state.hint.prompt)));
  document.addEventListener("claude-ask", (e) => ask(e.detail));
  document.addEventListener("keydown", (e) => e.key === "Escape" && !win.hidden && root.contains(document.activeElement) && (toggle(false), openBtn.focus()));

  const grow = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  };
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!busy) form.requestSubmit();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) return api.post("/api/assistant/stop", {});
    const text = input.value;
    input.value = "";
    grow();
    send(text);
  });
  chipsEl.addEventListener("click", (e) => e.target.closest("button") && send(e.target.closest("button").textContent));

  win.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-do]")?.dataset.do;
    if (what === "close") toggle(false);
    if (what === "chat") (view = "chat"), render();
    if (what === "memory" && !busy) (view = view === "memory" ? "chat" : "memory"), render();
    if (what === "reset") {
      if ((state.messages.length || state.summary) && !confirm("Zacząć nową rozmowę? To wspólny czat, więc obecna zniknie u Was obu.")) return;
      await api.post("/api/assistant/reset", {});
      view = "chat";
      await refresh();
      render();
    }
    if (what === "login") openLogin(e.target.closest("button"));
    if (what === "logout") {
      await api.post("/api/assistant/logout", {});
      await refresh();
      render();
    }
  });

  if (sessionStorage.getItem("claude-open") && !small.matches) toggle(true);
  else refresh().then(showHint);
})();
