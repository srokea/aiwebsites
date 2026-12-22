// Czat z Claude w prawym dolnym rogu (dokleja go auth-widget.js na kazdej stronie z menu).
// Serwer: routes/assistant.js. Kazdy podlacza wlasne konto Claude i widzi tylko swoja rozmowe.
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
        <button type="button" data-do="memory" title="Co o Tobie pamięta">${ICONS.memory}</button>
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
  let busy = false;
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

  function setBusy(on) {
    busy = on;
    const btn = form.querySelector("button");
    btn.innerHTML = on ? ICONS.stop : ICONS.send;
    btn.title = on ? "Przerwij" : "Wyślij";
    chipsEl.hidden = on || view !== "chat";
  }

  function render() {
    clearTimeout(poll);
    if (!state) return (body.innerHTML = `<p class="claude-info">Wczytuję…</p>`);
    if (!state.connected || !state.installed) view = "connect";
    else if (view === "connect") view = "chat";
    form.hidden = view !== "chat";
    root.querySelector('[data-do="reset"]').hidden = view === "connect";
    root.querySelector('[data-do="memory"]').hidden = view === "connect";
    root.querySelector('[data-do="memory"]').setAttribute("aria-pressed", String(view === "memory"));
    if (view === "connect") renderConnect();
    else if (view === "memory") renderMemory();
    else renderChat();
    setBusy(state.busy);
  }

  function renderChat() {
    body.innerHTML = "";
    if (!state.messages.length) {
      bubble("intro", `<p><strong>Cześć! W czym pomóc?</strong></p><p>Widzę firmy, notatki, terminy, klientów i Kasę. Niczego w nich nie zmieniam. Mogę za to zapisać pomysł do Bazy i zapamiętać, co mi powiesz.</p>`);
    }
    for (const m of state.messages) bubble(m.role, m.role === "user" ? `<p>${escapeHtml(m.text)}</p>` : format(m.text));
    chipsEl.innerHTML = chips().map((c) => `<button type="button">${escapeHtml(c)}</button>`).join("");
    toEnd();
    if (state.busy) {
      // odpowiedz zaczeta na innej stronie dokancza sie na serwerze - czekamy, az wroci
      bubble("assistant", `<p class="claude-status">Odpowiadam…</p>`);
      toEnd();
      poll = setTimeout(async () => {
        await refresh();
        render();
      }, 2000);
    }
  }

  function renderMemory() {
    body.innerHTML = `
      <h3>Co pamiętam</h3>
      ${
        state.notes.length
          ? `<ul class="claude-notes">${state.notes.map((n) => `<li><span>${escapeHtml(n.text)}</span><button type="button" data-forget="${n.id}">Zapomnij</button></li>`).join("")}</ul>`
          : `<p class="claude-info">Jeszcze nic. Napisz na przykład „zapamiętaj, że w piątki nie dzwonię”.</p>`
      }
      <h3>Konto Claude</h3>
      <p class="claude-info">Odpowiedzi idą z limitu Twojego konta Claude.</p>
      <p><button type="button" class="btn" data-do="disconnect">Odłącz moje konto</button> <button type="button" class="btn" data-do="chat">Wróć do rozmowy</button></p>`;
    body.scrollTop = 0;
  }

  function renderConnect() {
    if (!state.installed) {
      body.innerHTML = `<h3>Jeszcze chwila</h3><p class="claude-info">Na tym serwerze nie ma programu Claude Code, więc czat nie odpowie. Zainstaluje się sam przy najbliższej aktualizacji apki na serwerze.</p>`;
      return;
    }
    body.innerHTML = `
      <h3>Podłącz swoje konto Claude</h3>
      <p class="claude-info">Robisz to raz. Nic więcej nie płacisz: czat korzysta z Twojej subskrypcji Claude.</p>
      <ol class="claude-steps">
        <li>Na komputerze, na którym masz Claude Code, otwórz terminal i wpisz <code>claude setup-token</code></li>
        <li>Otworzy się przeglądarka. Zaloguj się i kliknij zgodę.</li>
        <li>W terminalu pojawi się długi kod od <code>sk-ant-oat01-</code>. Skopiuj go i wklej tutaj:</li>
      </ol>
      <form class="claude-connect"><input type="password" autocomplete="off" placeholder="sk-ant-oat01-…" aria-label="Kod z terminala"><button type="submit" class="btn primary">Podłącz</button></form>
      <p class="claude-error" hidden></p>
      <p class="claude-info">Każdy z Was podłącza własne konto, jednego nie wolno dzielić. Kod jest na serwerze zaszyfrowany. Pytania i dane potrzebne do odpowiedzi trafiają do Claude, ale bez PESEL-u, numeru dowodu, konta i adresu.</p>`;
  }

  // ---------- rozmowa ----------
  async function refresh() {
    try {
      state = await api.get("/api/assistant");
    } catch (err) {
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
      reply.insertAdjacentHTML("beforeend", `<p class="claude-error">${escapeHtml(message)}${code === "auth" ? ` <button type="button" data-do="disconnect">Podłącz ponownie</button>` : ""}</p>`);
      toEnd();
    };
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
          } else if (e.type === "tool") status = `${e.label}…`;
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
      if (!ended) failed("Połączenie się urwało. Odpowiedź może jeszcze dojść, otwórz czat za chwilę.");
      state.notes = (await api.get("/api/assistant")).notes; // mogl cos zapamietac
    } catch {
      failed("Brak połączenia z apką. Spróbuj jeszcze raz.");
    } finally {
      setBusy(false);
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
    if (busy) return; // odpowiedz wlasnie leci do tego okienka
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
    $(".claude-hint-text").innerHTML = `${escapeHtml(state.hint.text)} <b>${state.connected ? "Od czego zacząć?" : "Zapytaj Claude"}</b>`;
    hintEl.hidden = false;
    localStorage.setItem("claude-hint", `${new Date().toDateString()}|`);
    setTimeout(() => (hintEl.hidden = true), 14000);
  }

  openBtn.addEventListener("click", () => toggle(win.hidden));
  hintEl.addEventListener("click", async (e) => {
    if (e.target.closest(".claude-hint-x")) return hideHint();
    const prompt = state.hint.prompt;
    await toggle(true);
    send(prompt);
  });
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
    const forget = e.target.closest("[data-forget]");
    if (forget) {
      await api.del(`/api/assistant/notes/${forget.dataset.forget}`);
      await refresh();
      return render();
    }
    const what = e.target.closest("[data-do]")?.dataset.do;
    if (what === "close") toggle(false);
    if (what === "chat") (view = "chat"), render();
    if (what === "memory" && !busy) (view = view === "memory" ? "chat" : "memory"), render();
    if (what === "reset") {
      if (state.messages.length && !confirm("Zacząć nową rozmowę? Obecna zniknie. To, co zapamiętałem, zostaje.")) return;
      await api.post("/api/assistant/reset", {});
      view = "chat";
      await refresh();
      render();
    }
    if (what === "disconnect") {
      await api.del("/api/assistant/token");
      await refresh();
      render();
    }
  });
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = body.querySelector(".claude-error");
    try {
      await api.put("/api/assistant/token", { token: body.querySelector(".claude-connect input").value });
      await refresh();
      render();
      input.focus();
    } catch (error) {
      err.textContent = error.message;
      err.hidden = false;
    }
  });

  if (sessionStorage.getItem("claude-open") && !small.matches) toggle(true);
  else refresh().then(showHint);
})();
