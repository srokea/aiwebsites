// /api/assistant - wspolny czat z Claude Code w appce (server/assistant/). Rozmowa jest jedna dla
// wszystkich, ale kazda wiadomosc idzie z konta Claude osoby, ktora ja pisze.

const express = require("express");
const cli = require("../assistant/cli");
const service = require("../assistant/service");
const login = require("../assistant/login");
const { hint } = require("../assistant/today");

const router = express.Router();
const MAX_TEXT = 4000;

router.use((req, res, next) => {
  if (req.viaApiKey) return res.status(403).json({ error: "Asystent nie działa przez klucz API", code: "forbidden" });
  next();
});

router.get("/", async (req, res) => {
  const [installed, connected] = await Promise.all([cli.installed(), cli.loggedIn(req.user.id)]);
  let suggestion = null;
  try {
    suggestion = hint(req.user.display_name);
  } catch (err) {
    console.error("Asystent: nie policzylem podpowiedzi:", err.message);
  }
  res.json({
    installed,
    connected,
    busy: service.busyWith(),
    messages: service.lastMessages(80).map(({ user_id, ...m }) => ({ ...m, mine: user_id === req.user.id })),
    summary: service.chat().summary,
    hint: suggestion,
  });
});

router.post("/login", async (req, res) => {
  if (!(await cli.installed())) return res.status(503).json({ error: "Asystent nie jest jeszcze zainstalowany na serwerze", code: "not_installed" });
  const url = await login.begin(req.user.id);
  if (!url) return res.status(502).json({ error: "Claude nie podał linku. Spróbuj jeszcze raz.", code: "no_link" });
  res.json({ url });
});

router.post("/login/code", async (req, res) => {
  const code = String(req.body?.code || "").replace(/\s+/g, "");
  if (!/^[\w#%&=.~+/-]{6,2000}$/.test(code)) return res.status(400).json({ error: "To nie wygląda na kod ze strony Claude. Skopiuj go jeszcze raz.", code: "bad_code" });
  const result = await login.finish(req.user.id, code);
  if (result === "none") return res.status(409).json({ error: "Najpierw otwórz stronę logowania (krok 1).", code: "no_login" });
  if (result === "rejected") return res.status(400).json({ error: "Claude nie przyjął tego kodu. Otwórz stronę logowania jeszcze raz i weź nowy.", code: "rejected" });
  res.json({ connected: true });
});

router.post("/logout", async (req, res) => {
  await cli.logout(req.user.id);
  res.json({ connected: false });
});

router.post("/messages", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return res.status(400).json({ error: "Napisz coś", code: "empty" });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `Za długa wiadomość (najwyżej ${MAX_TEXT} znaków)`, code: "too_long" });
  const rawPage = typeof req.body.page === "string" ? req.body.page : "";
  const page = rawPage.startsWith("/") && rawPage.length <= 200 && !/[\s\x00-\x1f]/.test(rawPage) ? rawPage : "";

  if (!(await cli.installed())) return res.status(503).json({ error: "Asystent nie jest jeszcze zainstalowany na serwerze", code: "not_installed" });
  if (!(await cli.loggedIn(req.user.id))) return res.status(409).json({ error: "Najpierw zaloguj się do Claude", code: "not_connected" });
  // od tego miejsca do service.ask nic nie czeka - inaczej dwie wiadomosci poszlyby naraz
  const busy = service.busyWith();
  if (busy) return res.status(409).json({ error: `Claude jeszcze odpowiada (pyta ${busy}). Spróbuj za chwilę.`, code: "busy" });

  res.status(200).set({
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const emit = (line) => {
    if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(line)}\n`);
  };
  const ping = setInterval(() => emit({ type: "ping" }), 15000);
  try {
    await service.ask({ user: req.user, text, page, port: req.socket.localPort, emit });
  } finally {
    clearInterval(ping);
    if (!res.destroyed) res.end();
  }
});

router.post("/stop", (req, res) => {
  service.stop();
  res.json({ ok: true });
});

router.post("/reset", (req, res) => {
  service.reset();
  res.json({ ok: true });
});

module.exports = router;
