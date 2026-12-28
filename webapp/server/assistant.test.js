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
const { execFileSync } = require("node:child_process");
const express = require("express");
const cookieParser = require("cookie-parser");
const db = require("./db");
const { requireAuth, createSession } = require("./auth");
const mcp = require("./assistant/mcp");
const cli = require("./assistant/cli");
const { TOOLS } = require("./assistant/tools");
const { DOCS } = require("./routes/baza");
const { localDate } = require("./time");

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
// tak samo jak server/scripts/claude-login.js: loguje sie samo CLI, w katalogu tej osoby
const login = (user) => {
  const dirs = cli.userDirs(user.id);
  const [file, argv] = cli.command(["auth", "login"]);
  execFileSync(file, argv, { cwd: dirs.work, env: cli.cleanEnv(dirs) });
};
const last = (user) => JSON.parse(fs.readFileSync(path.join(tmp, `u${user.id}`, "config", "fake-last.json"), "utf8"));
const waitFor = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("nie doczekalem sie");
};
const idle = (user) => waitFor(async () => !(await json(user, "GET", "")).busy);

test("bez zalogowanego Claude Code 409 not_connected", async () => {
  const res = await call(ola, "POST", "/messages", { text: "hej" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "not_connected");
  const state = await json(ola, "GET", "");
  assert.deepEqual([state.connected, state.installed, state.busy, state.messages], [false, true, null, []]);
});

test("klucz API dostaje 403", async () => {
  db.prepare("INSERT INTO api_keys (user_id, key_hash) VALUES (?, ?)").run(ola.id, crypto.createHash("sha256").update("klucz").digest("hex"));
  for (const [method, url] of [["GET", ""], ["POST", "/messages"], ["POST", "/login"], ["POST", "/login/code"], ["POST", "/logout"], ["POST", "/reset"]]) {
    const res = await call(null, method, url, method === "GET" ? undefined : {}, { Authorization: "Bearer klucz" });
    assert.equal(res.status, 403, `${method} ${url}`);
  }
});

test("caly przeplyw: strumien, narzedzie przez MCP, zapis, srodowisko bez sekretow", async () => {
  login(ola);
  assert.equal((await json(ola, "GET", "")).connected, true);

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
  assert.equal(first.env.CLAUDE_CONFIG_DIR, path.join(tmp, `u${ola.id}`, "config"));
  assert.equal(path.basename(first.cwd), "work");
  for (const key of ["CALENDAR_SECRET", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "DB_FILE", "ASSISTANT_DIR"]) assert.equal(first.env[key], undefined, key);
  assert.doesNotMatch(JSON.stringify(first.env), /SEKRET/);
  assert.match(first.input, /strona apki|stronie apki: \/kasa\.html/);
  assert.ok(!first.argv.join(" ").includes("co dzisiaj?"), "wiadomosc nie moze isc w argumentach");
  assert.ok(first.argv.includes("--no-session-persistence"));
  assert.doesNotMatch(first.input, /Wcześniejsza rozmowa/);
  assert.equal(first.argv[first.argv.indexOf("--tools") + 1], "");
  assert.match(first.argv[first.argv.indexOf("--allowedTools") + 1], /^mcp__mmates__dzisiaj,/);
  // nonce po zakonczeniu nie dziala, plik z konfiguracja skasowany
  assert.equal((await fetch(first.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 404);
  assert.ok(!fs.readdirSync(path.join(tmp, `u${ola.id}`)).some((f) => f.startsWith("mcp-")));

  await send(ola, "a jutro?");
  assert.match(last(ola).input, /Wcześniejsza rozmowa[\s\S]*Ola: co dzisiaj\?\nTy: Już[\s\S]*Nowa wiadomość \(pisze Ola\):\na jutro\?$/);

  const state = await json(ola, "GET", "");
  assert.equal(state.connected, true);
  assert.equal(state.busy, null);
  assert.deepEqual(state.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.doesNotMatch(JSON.stringify([state, out]), /sk-ant|credentials/);
});

test("rozmowa jest wspolna, ale kazdy pisze ze swojego konta", async () => {
  const state = await json(jan, "GET", "");
  assert.equal(state.connected, false); // logowanie Oli nie dziala dla Jana
  assert.deepEqual([state.messages[0].text, state.messages[0].author, state.messages[0].mine], ["co dzisiaj?", "Ola", false]);
  assert.equal((await call(jan, "POST", "/messages", { text: "hej" })).status, 409);
  login(jan);
  await send(jan, "hej");
  const run = last(jan);
  assert.equal(run.env.CLAUDE_CONFIG_DIR, path.join(tmp, `u${jan.id}`, "config"));
  assert.match(run.input, /Ola: co dzisiaj/);
  assert.match(run.argv.join(" "), /Teraz pisze: Jan\./);
  const { messages } = await json(ola, "GET", "");
  assert.deepEqual(messages.slice(-2).map((m) => [m.role, m.author, m.mine]), [["user", "Jan", false], ["assistant", "Jan", false]]);
});

test("dluga rozmowa: starsza czesc idzie do streszczenia, ostatnie wiadomosci zostaja", async () => {
  const add = db.prepare("INSERT INTO assistant_messages (user_id, role, text) VALUES (?, ?, ?)");
  for (let i = 1; i <= 20; i++) {
    add.run(jan.id, "user", `pytanie nr ${i}.`);
    add.run(jan.id, "assistant", `odpowiedz nr ${i}.`);
  }
  await send(ola, "i co dalej?");
  await waitFor(async () => (await json(ola, "GET", "")).summary);
  const run = JSON.parse(fs.readFileSync(path.join(tmp, `u${ola.id}`, "config", "fake-summary.json"), "utf8"));
  assert.match(run.input, /^Dotychczasowe streszczenie:\n\(brak\)[\s\S]*Ola: co dzisiaj\?[\s\S]*Jan: pytanie nr 1\./);
  assert.doesNotMatch(run.input, /i co dalej/);
  assert.ok(!run.argv.includes("--mcp-config"));

  await send(jan, "a teraz?");
  const { input } = last(jan);
  assert.match(input, /^Streszczenie starszej części rozmowy:\n- ustalone: STRESZCZENIE Z ATRAPY\n\nWcześniejsza rozmowa[\s\S]*Ola: i co dalej\?/);
  assert.doesNotMatch(input, /pytanie nr 1\./);
  assert.match(input, /pytanie nr 20\./);
  // na ekranie nic nie znika
  assert.ok((await json(ola, "GET", "")).messages.some((m) => m.text === "pytanie nr 1."));
});

test("logowanie z okienka: link, zly kod, dobry kod", async () => {
  const ela = addUser("ela", "Ela");
  const code = (value) => call(ela, "POST", "/login/code", { code: value });
  assert.equal((await code("kod-bez-linku")).status, 409);
  assert.deepEqual(await json(ela, "POST", "/login"), { url: "https://claude.ai/oauth/authorize?atrapa=1" });
  assert.equal((await code("<script>")).status, 400);
  const bad = await code("zly-kod#stan");
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /zly-kod/);
  assert.equal((await json(ela, "GET", "")).connected, false);
  // po zlym kodzie trzeba wziac nowy link
  assert.equal((await code("dobry-kod#stan")).status, 409);
  await json(ela, "POST", "/login");
  assert.deepEqual(await (await code(" dobry-kod#stan\n")).json(), { connected: true });
  assert.equal((await json(ela, "GET", "")).connected, true);
  assert.equal((await json(jan, "GET", "")).connected, true);
});

test("walidacja wiadomosci", async () => {
  assert.equal((await call(ola, "POST", "/messages", { text: "   " })).status, 400);
  assert.equal((await call(ola, "POST", "/messages", { text: "a".repeat(4001) })).status, 400);
});

test("bledy CLI: wygasle logowanie, limit, awaria", async () => {
  for (const [word, code] of [["TEST_AUTH", "auth"], ["TEST_LIMIT", "limit"], ["TEST_BLAD", "failed"]]) {
    const end = (await send(ola, word)).at(-1);
    assert.equal(end.type, "error", word);
    assert.equal(end.code, code, word);
    assert.ok(end.error.length > 5);
    if (code === "auth") {
      assert.equal((await json(ola, "GET", "")).connected, false);
      await new Promise((r) => setTimeout(r, 20));
      login(ola);
      assert.equal((await json(ola, "GET", "")).connected, true);
    }
  }
});

test("jedna odpowiedz naraz, takze dla drugiej osoby, stop przerywa", async () => {
  // czytamy strumien na biezaco, zeby przerwac dopiero po pierwszym slowie odpowiedzi
  let got = "";
  const slow = call(ola, "POST", "/messages", { text: "TEST_WOLNO" }).then(async (res) => {
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) got += chunk;
    return got.trim().split("\n").map((l) => JSON.parse(l));
  });
  await waitFor(async () => (await json(ola, "GET", "")).busy);
  assert.equal((await json(jan, "GET", "")).busy, "Ola");
  const busy = await call(jan, "POST", "/messages", { text: "hej" });
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, "busy");

  await waitFor(async () => got.includes('"delta"'));
  assert.deepEqual(await json(ola, "POST", "/stop"), { ok: true });
  const out = await slow;
  assert.equal(out.at(-1).code, "stopped");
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

test("nowa rozmowa czysci wszystko u obu osob, wylogowanie dotyczy tylko jednej", async () => {
  assert.deepEqual(await json(ola, "POST", "/reset"), { ok: true });
  const state = await json(jan, "GET", "");
  assert.deepEqual([state.messages, state.summary], [[], ""]);
  assert.deepEqual(await json(ola, "POST", "/logout"), { connected: false });
  assert.equal((await json(ola, "GET", "")).connected, false);
  assert.equal((await json(jan, "GET", "")).connected, true);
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
    szczegoly_klienta: { id: Number(client) },
    dodaj_przypomnienie: { tytul: "Oddać klucze", kiedy: today, id_firmy: Number(lead), opis: leak },
    zmien_przypomnienie: { id: 1, tytul: "Oddać klucze do studia" },
    zmien_firme: { id: Number(lead), notatka: "Woli rano" },
  };
  const outputs = [];
  for (const tool of TOOLS) {
    const result = await run(tool.name, args[tool.name]);
    assert.equal(result.isError, false, `${tool.name}: ${result.content[0].text}`);
    outputs.push(result.content[0].text);
  }
  for (const doc of DOCS) outputs.push((await run("czytaj_dokument", { id: doc.id })).content[0].text);
  mcp.closeSession(nonce);

  const all = outputs.join("\n");
  assert.match(all, /Barber Testowy/);
  assert.match(all, /Zaległe|telefony_dzis/);
  for (const secret of [pesel, idCard, bank, bank.replace(/ /g, ""), home, "SEKRET", "2028-07-1"]) {
    assert.ok(!all.includes(secret), `wyciek: ${secret}`);
  }
  const state = await json(ola, "GET", "");
  // Meet jest dzis o 12:00: rano Claude zagrzewa, po poludniu status to juz "closing", wiec zostaja telefony
  assert.match(state.hint.text, /Barber Testowy o 12:00|^Ola, na dziś/);
  assert.match(state.hint.text, /telefon na dziś.*2 rachunki do ogarnięcia\.$/);
  assert.ok(state.hint.cta && state.hint.prompt);
});

test("Claude zapisuje: przypomnienie, Meet i oddzwonienie przy firmie, a pilnowanych rzeczy nie rusza", async () => {
  const niche = db.prepare("INSERT INTO niches (name, slug) VALUES ('Masaze', 'masaze')").run().lastInsertRowid;
  const lead = Number(db.prepare("INSERT INTO leads (niche_id, company_name, phone) VALUES (?, 'Masaz Probny', '600 200 300')").run(niche).lastInsertRowid);
  const nonce = mcp.openSession(jan.id);
  const run = async (name, args) => {
    const { result } = JSON.parse((await rpc(nonce, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).body);
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  const day = `${Number(localDate().slice(0, 4)) + 1}-01-04`;

  // samo przypomnienie: dla osoby, ktora pisze
  const mine = await run("dodaj_przypomnienie", { tytul: "Zadzwoń do drukarni", kiedy: day });
  assert.equal(mine.zapisane, true);
  const row = db.prepare("SELECT * FROM reminders WHERE title = 'Zadzwoń do drukarni'").get();
  assert.deepEqual([row.user_id, row.when_at, row.created_by], [jan.id, day, "Jan"]);
  await run("dodaj_przypomnienie", { tytul: "Wspólne", kiedy: `${day}T10:00`, dla: "obaj" });
  assert.equal(db.prepare("SELECT user_id FROM reminders WHERE title = 'Wspólne'").get().user_id, null);
  assert.ok(JSON.stringify(await run("kalendarz", { od: day, do: day })).includes("Zadzwoń do drukarni"));

  // bledy wracaja do Claude jako tekst i nic nie zapisuja
  const before = db.prepare("SELECT COUNT(*) c FROM reminders").get().c;
  assert.match((await run("dodaj_przypomnienie", { tytul: "x", kiedy: "2027-02-30" })).error, /datę/);
  assert.match((await run("dodaj_przypomnienie", { tytul: "x", kiedy: "2020-01-01" })).error, /minął/);
  assert.ok((await run("dodaj_przypomnienie", { tytul: "x", kiedy: day, dla: "Nieznajomy" })).error);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reminders").get().c, before);

  // odhaczenie i usuniecie
  await run("zmien_przypomnienie", { id: row.id, zrobione: true });
  assert.ok(db.prepare("SELECT done_at FROM reminders WHERE id = ?").get(row.id).done_at);
  await run("zmien_przypomnienie", { id: row.id, usun: true });
  assert.equal(db.prepare("SELECT 1 FROM reminders WHERE id = ?").get(row.id), undefined);

  // telefon do firmy z apki to "Oddzwon" przy niej, nie "Pamietaj" (rozpoznane po id albo numerze)
  assert.match((await run("dodaj_przypomnienie", { tytul: "Zadzwoń do Masaż Próbny", kiedy: day, id_firmy: lead })).error, /zmien_firme/);
  assert.match((await run("dodaj_przypomnienie", { tytul: "Zadzwoń do pani od masażu", kiedy: day, opis: "tel. 600-200-300" })).error, new RegExp(`id: ${lead}\\.`));
  db.prepare("UPDATE leads SET interested = 'dopiete' WHERE id = ?").run(lead);
  const called = await run("zmien_firme", { id: lead, oddzwonic: day, notatka: "Chciała wrócić do tematu w styczniu" });
  assert.equal(called.jest.oddzwonic, day);
  assert.ok(called.icloud_telefon);
  const pinned = () => db.prepare("SELECT callback_when, callback_pinned, interested FROM leads WHERE id = ?").get(lead);
  assert.deepEqual({ ...pinned() }, { callback_when: day, callback_pinned: 1, interested: "dopiete" }); // dopiety klient zostaje dopiety
  await run("zmien_firme", { id: lead, oddzwonic: "" });
  assert.equal(pinned().callback_pinned, 0);
  db.prepare("UPDATE leads SET interested = 'nieruszone', caller = '' WHERE id = ?").run(lead);

  // firma: termin sam zmienia status, notatka sie dopisuje
  await run("zmien_firme", { id: lead, spotkanie: `${day}T14:00`, kto: "Jan", notatka: "Chce galerię" });
  const l = db.prepare("SELECT * FROM leads WHERE id = ?").get(lead);
  assert.deepEqual([l.google_term, l.interested, l.caller], [`${day}T14:00`, "google_meet", "Jan"]);
  assert.ok((await run("zmien_firme", { id: lead, spotkanie: day })).error); // Meet bez godziny
  assert.ok((await run("zmien_firme", { id: lead, status: "Dopięte" })).error);
  assert.equal(db.prepare("SELECT interested FROM leads WHERE id = ?").get(lead).interested, "google_meet");
  mcp.closeSession(nonce);
});
