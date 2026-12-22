// /api/assistant - czat z Claude Code w appce (server/assistant/). Kazdy korzysta WYLACZNIE ze
// swojego konta Claude i widzi tylko swoje wiadomosci i notatki.

const express = require("express");
const db = require("../db");
const { encrypt, decrypt } = require("../calendarSecret");
const cli = require("../assistant/cli");
const service = require("../assistant/service");
const { hint } = require("../assistant/today");

const router = express.Router();
const MAX_TEXT = 4000;
const TOKEN_FORMAT = /^sk-ant-oat01-[A-Za-z0-9_-]{1,500}$/;

router.use((req, res, next) => {
  if (req.viaApiKey) return res.status(403).json({ error: "Asystent nie działa przez klucz API", code: "forbidden" });
  next();
});

const account = (userId) => db.prepare("SELECT token_enc FROM assistant_accounts WHERE user_id = ?").get(userId);

router.get("/", async (req, res) => {
  const installed = await cli.installed();
  const messages = db
    .prepare("SELECT id, role, text, created_at FROM assistant_messages WHERE user_id = ? ORDER BY id DESC LIMIT 60")
    .all(req.user.id)
    .reverse();
  const notes = db.prepare("SELECT id, text, created_at FROM assistant_notes WHERE user_id = ? ORDER BY id").all(req.user.id);
  let suggestion = null;
  try {
    suggestion = hint(req.user.display_name);
  } catch (err) {
    console.error("Asystent: nie policzylem podpowiedzi:", err.message);
  }
  res.json({ installed, connected: Boolean(account(req.user.id)), busy: service.isBusy(req.user.id), messages, notes, hint: suggestion });
});

router.put("/token", (req, res) => {
  const token = String(req.body?.token || "").replace(/\s+/g, "");
  if (!TOKEN_FORMAT.test(token)) {
    return res.status(400).json({ error: "To nie wygląda na token. Powinien zaczynać się od sk-ant-oat01-", code: "bad_token" });
  }
  service.stop(req.user.id, { discard: true });
  // inne konto = nowa sesja CLI (kontekst rozmowy i tak dolozymy z bazy)
  db.prepare(
    `INSERT INTO assistant_accounts (user_id, token_enc) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET token_enc = excluded.token_enc, connected_at = datetime('now'), session_id = '', last_error = ''`
  ).run(req.user.id, encrypt(token));
  res.json({ connected: true });
});

router.delete("/token", (req, res) => {
  service.stop(req.user.id, { discard: true });
  db.prepare("DELETE FROM assistant_accounts WHERE user_id = ?").run(req.user.id);
  res.json({ connected: false });
});

router.post("/messages", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return res.status(400).json({ error: "Napisz coś", code: "empty" });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `Za długa wiadomość (najwyżej ${MAX_TEXT} znaków)`, code: "too_long" });
  const rawPage = typeof req.body.page === "string" ? req.body.page : "";
  const page = rawPage.startsWith("/") && rawPage.length <= 200 && !/[\s\x00-\x1f]/.test(rawPage) ? rawPage : "";

  if (!(await cli.installed())) return res.status(503).json({ error: "Asystent nie jest jeszcze zainstalowany na serwerze", code: "not_installed" });

  // od tego miejsca do service.ask nic nie czeka - inaczej limity dalyby sie obejsc
  const notConnected = () => res.status(409).json({ error: "Najpierw podłącz swoje konto Claude", code: "not_connected" });
  const row = account(req.user.id);
  if (!row) return notConnected();
  let token;
  try {
    token = decrypt(row.token_enc);
  } catch {
    return notConnected();
  }
  if (service.isBusy(req.user.id)) return res.status(409).json({ error: "Jeszcze odpowiadam na poprzednie pytanie", code: "busy" });
  if (service.isFull()) return res.status(409).json({ error: "Asystent jest teraz zajęty. Spróbuj za chwilę.", code: "busy" });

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
    await service.ask({ user: req.user, token, text, page, port: req.socket.localPort, emit });
  } finally {
    clearInterval(ping);
    if (!res.destroyed) res.end();
  }
});

router.post("/stop", (req, res) => {
  service.stop(req.user.id);
  res.json({ ok: true });
});

router.post("/reset", (req, res) => {
  service.stop(req.user.id, { discard: true });
  db.prepare("DELETE FROM assistant_messages WHERE user_id = ?").run(req.user.id);
  db.prepare("UPDATE assistant_accounts SET session_id = '', last_error = '' WHERE user_id = ?").run(req.user.id);
  res.json({ ok: true });
});

router.delete("/notes/:id", (req, res) => {
  const info = db.prepare("DELETE FROM assistant_notes WHERE id = ? AND user_id = ?").run(Number(req.params.id) || 0, req.user.id);
  if (!info.changes) return res.status(404).json({ error: "Nie ma takiej notatki" });
  res.json({ ok: true });
});

module.exports = router;
