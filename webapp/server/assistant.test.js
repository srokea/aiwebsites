// npm test - asystent: przeplyw z atrapa CLI, izolacja kont, limity, MCP i brak danych wrazliwych
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "asystent-test-"));
process.env.DB_FILE = ":memory:";
process.env.ASSISTANT_DIR = tmp;
process.env.CALENDAR_SECRET = "SEKRET-SERWERA-123";
process.env.ANTHROPIC_API_KEY = "SEKRET-KLUCZ-API";
process.env.ANTHROPIC_AUTH_TOKEN = "SEKRET-AUTH";
process.env.CLAUDE_CODE_OAUTH_TOKEN = "SEKRET-TOKEN-SERWERA";
process.env.CLAUDE_BIN = path.join(__dirname, "assistant", "fake-claude.cjs");

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const db = require("./db");
const { requireAuth, createSession } = require("./auth");
const mcp = require("./assistant/mcp");
const { TOOLS } = require("./assistant/tools");
const { DOCS } = require("./routes/baza");
const { localDate } = require("./time");

const TOKEN_A = "sk-ant-oat01-AAAAAAAAAAAAAAAA";
const TOKEN_B = "sk-ant-oat01-BBBBBBBBBBBBBBBB";
let server, base, port, ola, jan;

const addUser = (username, name) => {
  const id = db.prepare("INSERT INTO users (username, display_name, role, password_hash) VALUES (?, ?, 'user', 'SEKRET-HASH')").run(username, name).lastInsertRowid;
  return { id, cookie: `session=${createSession(id)}` };
};

test.before(async () => {
  ola = addUser("ola", "Ola");
  jan = addUser("jan", "Jan");
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/internal/mcp", mcp.router);
  app.use("/api", requireAuth);
  app.use("/api/assistant", require("./routes/assistant"));
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});

test.after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const call = (user, method, url, body, headers = {}) =>
  fetch(`${base}/api/assistant${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...(user ? { Cookie: user.cookie } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
const json = async (...args) => (await call(...args)).json();
const lines = async (res) => (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
const send = async (user, text, extra = {}) => lines(await call(user, "POST", "/messages", { text, ...extra }));
const last = (user) => JSON.parse(fs.readFileSync(path.join(tmp, `u${user.id}`, "config", "fake-last.json"), "utf8"));
const waitFor = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("nie doczekalem sie");
};
const idle = (user) => waitFor(async () => !(await json(user, "GET", "")).busy);

test("bez tokenu 409 not_connected, zly format tokenu 400", async () => {
  const res = await call(ola, "POST", "/messages", { text: "hej" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "not_connected");
  const bad = await call(ola, "PUT", "/token", { token: "sk-ant-api03-cos-tam" });
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /cos-tam/);
  assert.equal((await json(ola, "GET", "")).connected, false);
  assert.equal((await json(ola, "GET", "")).installed, true);
});

test("klucz API dostaje 403", async () => {
  db.prepare("INSERT INTO api_keys (user_id, key_hash) VALUES (?, ?)").run(ola.id, crypto.createHash("sha256").update("klucz").digest("hex"));
  for (const [method, url] of [["GET", ""], ["POST", "/messages"], ["PUT", "/token"], ["POST", "/reset"]]) {
    const res = await call(null, method, url, method === "GET" ? undefined : {}, { Authorization: "Bearer klucz" });
    assert.equal(res.status, 403, `${method} ${url}`);
  }
});

test("caly przeplyw: strumien, narzedzie przez MCP, zapis, wznowienie sesji, srodowisko bez sekretow", async () => {
  // token wklejony z bialymi znakami tez dziala
  assert.deepEqual(await json(ola, "PUT", "/token", { token: ` ${TOKEN_A.slice(0, 20)}\n${TOKEN_A.slice(20)} ` }), { connected: true });
  assert.doesNotMatch(db.prepare("SELECT token_enc FROM assistant_accounts").pluck().get(), /AAAA/);

  const res = await call(ola, "POST", "/messages", { text: "co dzisiaj?", page: "/kasa.html" });
  assert.equal(res.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "no-cache, no-transform");
  assert.equal(res.headers.get("x-accel-buffering"), "no");
  const out = await lines(res);
  assert.equal(out[0].type, "start");
  assert.equal(out[0].userMessage.text, "co dzisiaj?");
  assert.deepEqual(out.find((l) => l.type === "tool"), { type: "tool", label: "Sprawdzam kalendarz" });
  const done = out.at(-1);
  assert.equal(done.type, "done");
  assert.equal(done.message.text, out.filter((l) => l.type === "delta").map((l) => l.text).join(""));
  assert.match(done.message.text, /sprawdzam\.\n\nZaległe telefony: \*\*0\*\*/);

  const first = last(ola);
  assert.equal(first.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN_A);
  assert.equal(first.env.CLAUDE_CONFIG_DIR, path.join(tmp, `u${ola.id}`, "config"));
  assert.equal(path.basename(first.cwd), "work");
  for (const key of ["CALENDAR_SECRET", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DB_FILE", "ASSISTANT_DIR"]) assert.equal(first.env[key], undefined, key);
  assert.doesNotMatch(JSON.stringify(first.env), /SEKRET/);
  assert.match(first.input, /strona apki|stronie apki: \/kasa\.html/);
  assert.ok(!first.argv.join(" ").includes("co dzisiaj?"), "wiadomosc nie moze isc w argumentach");
  assert.ok(first.argv.includes("--session-id"));
  assert.equal(first.argv[first.argv.indexOf("--tools") + 1], "");
  assert.match(first.argv[first.argv.indexOf("--allowedTools") + 1], /^mcp__mmates__dzisiaj,/);
  // nonce po zakonczeniu nie dziala, plik z konfiguracja skasowany
  assert.equal((await fetch(first.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 404);
  assert.ok(!fs.readdirSync(path.join(tmp, `u${ola.id}`)).some((f) => f.startsWith("mcp-")));

  await send(ola, "a jutro?");
  const second = last(ola);
  assert.equal(second.argv[second.argv.indexOf("--resume") + 1], first.argv[first.argv.indexOf("--session-id") + 1]);
  assert.doesNotMatch(second.input, /Wcześniejsza rozmowa/);

  const state = await json(ola, "GET", "");
  assert.equal(state.connected, true);
  assert.equal(state.busy, false);
  assert.deepEqual(state.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.doesNotMatch(JSON.stringify([state, out]), /sk-ant|token_enc/);
});

test("gdy sesji CLI juz nie ma, zaczyna nowa z historia z bazy", async () => {
  db.prepare("UPDATE assistant_accounts SET session_id = '33333333-3333-4333-8333-333333333333' WHERE user_id = ?").run(ola.id);
  const out = await send(ola, "pamietasz?");
  assert.equal(out.at(-1).type, "done");
  assert.equal(out.filter((l) => l.type === "start").length, 1);
  const run = last(ola);
  assert.ok(run.argv.includes("--session-id"));
  assert.match(run.input, /Wcześniejsza rozmowa[\s\S]*co dzisiaj\?[\s\S]*Nowa wiadomość:\npamietasz\?$/);
});

test("drugi uzytkownik nie widzi cudzych rzeczy i nie korzysta z cudzego tokenu", async () => {
  db.prepare("INSERT INTO assistant_notes (user_id, text) VALUES (?, 'notatka Oli')").run(ola.id);
  const noteId = db.prepare("SELECT id FROM assistant_notes").pluck().get();
  const state = await json(jan, "GET", "");
  assert.equal(state.connected, false);
  assert.deepEqual([state.messages, state.notes], [[], []]);
  assert.equal((await call(jan, "POST", "/messages", { text: "hej" })).status, 409);
  assert.equal((await call(jan, "DELETE", `/notes/${noteId}`)).status, 404);
  await json(jan, "PUT", "/token", { token: TOKEN_B });
  await send(jan, "hej");
  const run = last(jan);
  assert.equal(run.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN_B);
  assert.doesNotMatch(run.input, /co dzisiaj/);
  assert.doesNotMatch(run.argv.join(" "), /notatka Oli/);
  await json(jan, "POST", "/reset");
  assert.equal((await json(ola, "GET", "")).messages.length, 6);
});

test("walidacja wiadomosci", async () => {
  assert.equal((await call(ola, "POST", "/messages", { text: "   " })).status, 400);
  assert.equal((await call(ola, "POST", "/messages", { text: "a".repeat(4001) })).status, 400);
});

test("bledy CLI: zly token, limit, awaria", async () => {
  for (const [word, code] of [["TEST_AUTH", "auth"], ["TEST_LIMIT", "limit"], ["TEST_BLAD", "failed"]]) {
    const end = (await send(ola, word)).at(-1);
    assert.equal(end.type, "error", word);
    assert.equal(end.code, code, word);
    assert.ok(end.error.length > 5);
  }
});

test("jedna odpowiedz naraz, stop przerywa, limit dwoch procesow", async () => {
  await json(jan, "PUT", "/token", { token: TOKEN_B });
  // czytamy strumien na biezaco, zeby przerwac dopiero po pierwszym slowie odpowiedzi
  let got = "";
  const slow = call(ola, "POST", "/messages", { text: "TEST_WOLNO" }).then(async (res) => {
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) got += chunk;
    return got.trim().split("\n").map((l) => JSON.parse(l));
  });
  await waitFor(async () => (await json(ola, "GET", "")).busy);
  const busy = await call(ola, "POST", "/messages", { text: "hej" });
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, "busy");

  const other = call(jan, "POST", "/messages", { text: "TEST_WOLNO" }).then(lines);
  await waitFor(async () => (await json(jan, "GET", "")).busy);
  const third = addUser("ela", "Ela");
  await json(third, "PUT", "/token", { token: TOKEN_B });
  assert.equal((await (await call(third, "POST", "/messages", { text: "hej" })).json()).code, "busy");

  await waitFor(async () => got.includes('"delta"'));
  assert.deepEqual(await json(ola, "POST", "/stop"), { ok: true });
  await json(jan, "POST", "/stop");
  const out = await slow;
  assert.equal(out.at(-1).code, "stopped");
  await other;
  await idle(ola);
  // to, co zdazylo przyjsc, zostaje w rozmowie
  assert.match((await json(ola, "GET", "")).messages.at(-1).text, /^Już/);
});

test("limit czasu", async () => {
  process.env.ASSISTANT_TIMEOUT_MS = "1500";
  try {
    assert.equal((await send(ola, "TEST_WOLNO")).at(-1).code, "timeout");
  } finally {
    delete process.env.ASSISTANT_TIMEOUT_MS;
  }
});

test("zamkniecie przegladarki nie przerywa odpowiedzi", async () => {
  const abort = new AbortController();
  const res = await fetch(`${base}/api/assistant/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: ola.cookie },
    body: JSON.stringify({ text: "dokoncz mimo to" }),
    signal: abort.signal,
  });
  await res.body.getReader().read();
  abort.abort();
  await idle(ola);
  const { messages } = await json(ola, "GET", "");
  assert.equal(messages.at(-2).text, "dokoncz mimo to");
  assert.match(messages.at(-1).text, /Kalendarzu/);
});

test("nowa rozmowa czysci wiadomosci, notatki zostaja; rozlaczenie usuwa token", async () => {
  assert.deepEqual(await json(ola, "POST", "/reset"), { ok: true });
  const state = await json(ola, "GET", "");
  assert.deepEqual(state.messages, []);
  assert.equal(state.notes.length, 1);
  assert.deepEqual(await json(ola, "DELETE", `/notes/${state.notes[0].id}`), { ok: true });
  assert.deepEqual(await json(ola, "DELETE", "/token"), { connected: false });
  assert.equal((await json(ola, "GET", "")).connected, false);
});

// fetch nie pozwala podac wszystkich naglowkow, wiec surowe http
const rpc = (nonce, body, headers = {}, method = "POST") =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: `/internal/mcp/${nonce}`, method, headers: { "Content-Type": "application/json", ...headers } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, body: data ? data : "" }));
      }
    );
    req.on("error", reject);
    req.end(method === "POST" ? JSON.stringify(body) : undefined);
  });
const ping = { jsonrpc: "2.0", id: 1, method: "ping" };

test("MCP: tylko z waznym nonce, lokalnie i bez naglowkow przekazania", async () => {
  const nonce = mcp.openSession(ola.id);
  assert.equal((await rpc(nonce, ping)).status, 200);
  assert.equal((await rpc("0".repeat(64), ping)).status, 404);
  assert.equal((await rpc(nonce, ping, { "cf-connecting-ip": "1.2.3.4" })).status, 404);
  assert.equal((await rpc(nonce, ping, { "x-forwarded-for": "1.2.3.4" })).status, 404);
  assert.equal((await rpc(nonce, ping, {}, "GET")).status, 405);
  assert.equal((await rpc(nonce, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal(JSON.parse((await rpc(nonce, { jsonrpc: "2.0", id: 2, method: "tools/list" })).body).result.tools.length, TOOLS.length);
  mcp.closeSession(nonce);
  assert.equal((await rpc(nonce, ping)).status, 404);
});

test("zadne narzedzie nie zwraca PESEL-u, dowodu, konta, adresu domowego ani sekretow", async () => {
  const today = localDate();
  const pesel = "12345678901";
  const idCard = "ABC987654";
  const bank = "12 1140 2004 0000 3002 0135 5387";
  const home = "ul. Tajemnicza 77, Zmyslowo";
  db.prepare("INSERT INTO contractor (id, full_name, address, pesel, id_card, bank_account, signature) VALUES (1, 'Jan Testowy', ?, ?, ?, ?, 'data:image/png;base64,SEKRETPODPIS')").run(home, pesel, idCard, bank);
  const leak = `pesel ${pesel}, dowod ${idCard}, konto ${bank.replace(/ /g, "")}, dom ${home}`;
  const niche = db.prepare("INSERT INTO niches (name, slug) VALUES ('Barberzy', 'barberzy')").run().lastInsertRowid;
  const lead = db
    .prepare("INSERT INTO leads (niche_id, company_name, city, phone, interested, caller, callback_when, google_term, dopiete_at, research_notes, reminder) VALUES (?, 'Barber Testowy', 'Zmyslowo', '600 100 200', 'closing', 'Ola', ?, ?, ?, ?, ?)")
    .run(niche, today, `${today}T12:00`, `${today}T09:00:00.000Z`, leak, leak).lastInsertRowid;
  db.prepare("INSERT INTO lead_notes (lead_id, content) VALUES (?, ?)").run(lead, leak);
  const client = db.prepare("INSERT INTO clients (lead_id, name, notes) VALUES (?, 'Barber Testowy', ?)").run(lead, leak).lastInsertRowid;
  const contract = db.prepare("INSERT INTO contracts (client_id, number, signed_on, starts_on, status, onetime_grosze, monthly_grosze, notes) VALUES (?, '1/2026', ?, ?, 'podpisana', 30000, 10000, ?)").run(client, today, today, leak).lastInsertRowid;
  db.prepare("INSERT INTO bills (contract_id, number, year, seq, issued_on, kind, total_grosze, due_on, snapshot) VALUES (?, '1/12/2026', 2026, 1, ?, 'wykonanie', 30000, ?, ?)").run(contract, today, today, JSON.stringify({ leak }));
  db.prepare("INSERT INTO calendar_accounts (user_id, username, secret) VALUES (?, 'ola@example.com', 'SEKRET-ICLOUD')").run(ola.id);
  db.prepare("INSERT INTO ideas (title, note) VALUES ('Pomysl', ?)").run(leak);

  const nonce = mcp.openSession(ola.id);
  const run = async (name, args = {}) => {
    const res = await rpc(nonce, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return JSON.parse(res.body).result;
  };
  const args = {
    dzisiaj: { wszystkich: true },
    szukaj_firmy: { tekst: "barber" },
    szczegoly_firmy: { id: Number(lead) },
    czytaj_dokument: { id: "samouczek" },
    dodaj_pomysl: { tytul: "Nowy", opis: "opis" },
    zapamietaj: { tekst: `lubi kawe, ${leak}` },
    zapomnij: { id: 999999 },
  };
  const outputs = [];
  for (const tool of TOOLS) {
    const result = await run(tool.name, args[tool.name]);
    if (tool.name !== "zapomnij") assert.equal(result.isError, false, `${tool.name}: ${result.content[0].text}`);
    outputs.push(result.content[0].text);
  }
  for (const doc of DOCS) outputs.push((await run("czytaj_dokument", { id: doc.id })).content[0].text);
  mcp.closeSession(nonce);

  const all = outputs.join("\n");
  assert.match(all, /Barber Testowy/);
  assert.match(all, /Zaległe|telefony_dzis/);
  for (const secret of [pesel, idCard, bank, bank.replace(/ /g, ""), home, "SEKRET", "2028-07-1", TOKEN_A, TOKEN_B]) {
    assert.ok(!all.includes(secret), `wyciek: ${secret}`);
  }
  // zapis tylko w obrebie wlasnych notatek
  const noteId = db.prepare("SELECT id FROM assistant_notes WHERE user_id = ?").pluck().get(ola.id);
  const janNonce = mcp.openSession(jan.id);
  const res = await rpc(janNonce, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "zapomnij", arguments: { id: noteId } } });
  assert.equal(JSON.parse(res.body).result.isError, true);
  mcp.closeSession(janNonce);

  const state = await json(ola, "GET", "");
  assert.match(state.hint.text, /^Masz .*telefon na dziś.*2 rachunki do ogarnięcia\.$/);
  assert.equal(state.hint.prompt, "Co mam teraz zrobić?");
});
