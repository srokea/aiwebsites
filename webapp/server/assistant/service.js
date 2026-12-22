// Jedna odpowiedz asystenta: proces CLI, jego zdarzenia i zapis do bazy. Zamkniecie przegladarki
// niczego nie przerywa - odpowiedz konczy sie i zapisuje; przerywa tylko stop() (albo limit czasu).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const cli = require("./cli");
const mcp = require("./mcp");
const { systemPrompt, SUMMARY } = require("./prompt");
const { TOOLS, toolLabel } = require("./tools");
const { redact } = require("./redact");

// Kiedy rozmowa urosnie, starsza czesc idzie do streszczenia, a ostatnie wiadomosci zostaja w calosci
const COMPACT_AT = 40;
const COMPACT_CHARS = 30000;
const KEEP = 12;
const timeoutMs = () => Number(process.env.ASSISTANT_TIMEOUT_MS) || 120000;

const ERRORS = {
  auth: "Twoje logowanie do Claude wygasło. Zaloguj się jeszcze raz.",
  limit: "Skończył się limit na Twoim koncie Claude. Spróbuj później.",
  timeout: "Odpowiedź trwała za długo i ją przerwałem. Spróbuj zapytać prościej.",
  stopped: "Przerwane.",
  failed: "Coś poszło nie tak. Spróbuj jeszcze raz.",
};

let current = null; // jedna wspolna rozmowa = jedna odpowiedz naraz
let summarising = null; // proces streszczajacy starsza czesc

const MESSAGE = "SELECT m.id, m.user_id, m.role, m.text, m.created_at, u.display_name AS author FROM assistant_messages m JOIN users u ON u.id = m.user_id";
const chat = () => db.prepare("SELECT summary, upto_id FROM assistant_chat WHERE id = 1").get();
const lastMessages = (limit) => db.prepare(`${MESSAGE} ORDER BY m.id DESC LIMIT ?`).all(limit).reverse();

function saveMessage(userId, role, text) {
  const info = db.prepare("INSERT INTO assistant_messages (user_id, role, text) VALUES (?, ?, ?)").run(userId, role, text);
  return db.prepare(`${MESSAGE} WHERE m.id = ?`).get(info.lastInsertRowid);
}

// komu teraz odpowiada (imie) albo null
const busyWith = () => current?.author || null;

function stop() {
  current?.abort("stopped");
}

// Nowa rozmowa dla obu osob. Odpowiedz w trakcie przepada, streszczenie tez.
function reset() {
  if (current) current.discard = true;
  stop();
  summarising?.kill("SIGKILL");
  db.transaction(() => {
    db.prepare("DELETE FROM assistant_messages").run();
    db.prepare("UPDATE assistant_chat SET summary = '', upto_id = 0 WHERE id = 1").run();
  })();
}

function errorCode(text) {
  if (/authentication|unauthorized|invalid (api key|bearer|x-api-key|oauth|token)|oauth token|\b401\b|\/login|not logged in/i.test(text)) return "auth";
  if (/rate.?limit|usage limit|hit your .{0,20}limit|limit reached|\b429\b|billing|credit balance/i.test(text)) return "limit";
  return "failed";
}

const transcript = (rows) => rows.map((r) => `${r.role === "user" ? r.author : "Ty"}: ${r.text.slice(0, 1500)}`).join("\n");

// to, co bylo wczesniej: streszczenie + wiadomosci, ktorych ono jeszcze nie obejmuje
function context(beforeId) {
  const { summary, upto_id } = chat();
  const rows = db.prepare(`${MESSAGE} WHERE m.id > ? AND m.id < ? ORDER BY m.id DESC LIMIT ${COMPACT_AT + KEEP}`).all(upto_id, beforeId).reverse();
  return [
    summary && `Streszczenie starszej części rozmowy:\n${summary}\n\n`,
    rows.length && `Wcześniejsza rozmowa (dla kontekstu, nie odpowiadaj na nią ponownie):\n${transcript(rows)}\n\n`,
  ].filter(Boolean).join("");
}

// Streszcza starsza czesc rozmowy w tle, z konta osoby, ktora wlasnie pisala. Nieudane streszczenie
// niczego nie psuje: sprobujemy po nastepnej odpowiedzi.
function compact(user) {
  if (summarising) return;
  const { summary, upto_id } = chat();
  const rows = db.prepare(`${MESSAGE} WHERE m.id > ? ORDER BY m.id`).all(upto_id);
  if (rows.length <= COMPACT_AT && !(rows.length > KEEP && rows.reduce((n, r) => n + r.text.length, 0) > COMPACT_CHARS)) return;
  const old = rows.slice(0, -KEEP).slice(0, 80);
  const last = old.at(-1).id;
  let child;
  try {
    child = cli.start({ dirs: cli.userDirs(user.id), args: cli.summaryArgs(SUMMARY) });
  } catch {
    return;
  }
  summarising = child;
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs());
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.stdin.end(redact(`Dotychczasowe streszczenie:\n${summary || "(brak)"}\n\nNowe wiadomości:\n${transcript(old)}`));
  const end = (exitCode) => {
    clearTimeout(timer);
    if (summarising !== child) return;
    summarising = null;
    // upto_id w warunku: gdyby w miedzyczasie ktos zaczal nowa rozmowe, stare streszczenie przepada
    const same = db.prepare("SELECT 1 FROM assistant_messages WHERE id = ?").get(last);
    if (exitCode === 0 && out.trim() && same) {
      db.prepare("UPDATE assistant_chat SET summary = ?, upto_id = ? WHERE id = 1 AND upto_id = ?").run(redact(out.trim()).slice(0, 6000), last, upto_id);
    } else if (exitCode !== 0) console.error("Asystent: streszczenie rozmowy sie nie udalo, sprobuje pozniej");
  };
  child.on("error", () => end(-1));
  child.on("close", end);
}

// Jedno uruchomienie CLI. Zwraca { code: null | "auth" | ..., final }
function attempt(job, { user, prompt, port }) {
  return new Promise((resolve) => {
    const dirs = cli.userDirs(user.id);
    const nonce = mcp.openSession(user.id);
    const mcpConfig = path.join(dirs.root, `mcp-${crypto.randomBytes(8).toString("hex")}.json`);
    let child;
    let result = null;
    let apiError = "";
    let stderr = "";
    let done = false;
    let lingering = null;

    const finish = (outcome) => {
      if (done) return;
      done = true;
      clearTimeout(lingering);
      job.kill = null;
      mcp.closeSession(nonce);
      try {
        fs.unlinkSync(mcpConfig);
      } catch {
        // pliku moglo nie byc (blad przed zapisem)
      }
      resolve(outcome);
    };

    const onEvent = (e) => {
      if (e.type === "system" && e.subtype === "api_retry") {
        apiError = String(e.error || "");
        // zly token i brak srodkow nie naprawia sie same - nie czekamy na kolejne proby
        if (apiError === "authentication_failed" || apiError === "billing_error") child.kill();
      } else if (e.type === "assistant" && e.error) {
        apiError = String(e.error);
      } else if (e.type === "stream_event" && !e.parent_tool_use_id) {
        const ev = e.event || {};
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          job.delta((job.newBlock && job.text ? "\n\n" : "") + ev.delta.text);
          job.newBlock = false;
        } else if (ev.type === "content_block_start" && ev.content_block?.type === "text") {
          job.newBlock = true;
        } else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
          job.newBlock = true;
          job.emit({ type: "tool", label: toolLabel(ev.content_block.name) });
        }
      } else if (e.type === "result") {
        result = e;
        // odpowiedz gotowa - gdyby proces nie konczyl sie sam, domykamy go
        lingering = setTimeout(() => child.kill(), 5000);
      }
    };

    try {
      fs.writeFileSync(
        mcpConfig,
        JSON.stringify({ mcpServers: { mmates: { type: "http", url: `http://127.0.0.1:${port}/internal/mcp/${nonce}` } } }),
        { mode: 0o600 }
      );
      const args = cli.buildArgs({ mcpConfig, systemPrompt: redact(systemPrompt(user)), tools: TOOLS.map((t) => t.name) });
      child = cli.start({ dirs, args });
    } catch (err) {
      console.error("Asystent: nie udalo sie uruchomic CLI:", err.code || "blad");
      return finish({ code: "failed" });
    }
    job.kill = () => child.kill("SIGKILL");

    const parser = cli.lineParser(onEvent);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => parser.push(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4000)));
    child.stdin.on("error", () => {}); // CLI moze skonczyc, zanim przeczyta wiadomosc
    child.stdin.end(prompt);
    child.on("error", (err) => {
      console.error("Asystent: CLI nie wystartowal:", err.code || "blad");
      finish({ code: "failed" });
    });
    child.on("close", (exitCode) => {
      parser.end();
      if (result && !result.is_error) return finish({ code: null, final: String(result.result || "") });
      const details = [apiError, result?.result, ...(result?.errors || []), stderr].filter(Boolean).join(" ");
      const code = errorCode(details);
      if (!job.reason) console.error(`Asystent: CLI zakonczyl sie bledem (${exitCode}, ${code}):`, redact(details).slice(0, 300));
      finish({ code });
    });
    if (job.reason) job.kill(); // stop przyszedl w trakcie uruchamiania
  });
}

// Zaklada zadanie od razu (synchronicznie), zeby dwa szybkie zapytania nie przeszly oba.
// emit(obiekt) dostaje linie strumienia; obietnica konczy sie po zapisaniu odpowiedzi.
function ask({ user, text, page, port, emit }) {
  const job = {
    author: user.display_name,
    text: "",
    newBlock: false,
    reason: null,
    discard: false,
    kill: null,
    emit,
    delta(part) {
      this.text += part;
      this.emit({ type: "delta", text: part });
    },
    abort(reason) {
      if (this.reason) return;
      this.reason = reason;
      this.kill?.();
    },
  };
  current = job;
  const timer = setTimeout(() => job.abort("timeout"), timeoutMs());

  const run = async () => {
    const userMessage = saveMessage(user.id, "user", text);
    emit({ type: "start", userMessage });

    // strona, na ktorej ktos jest, to kontekst
    const body = `${page ? `(Jestem teraz na stronie apki: ${page})\n` : ""}${text}`;
    const prompt = redact(`${context(userMessage.id)}Nowa wiadomość (pisze ${user.display_name}):\n${body}`);
    const outcome = await attempt(job, { user, port, prompt });

    const code = job.reason || outcome.code;
    if (code === "auth") cli.loginRejected(user.id);
    if (!code) {
      if (!job.text && outcome.final) job.delta(outcome.final);
      if (job.discard) return emit({ type: "error", code: "stopped", error: ERRORS.stopped });
      if (!job.text) return emit({ type: "error", code: "failed", error: ERRORS.failed });
      emit({ type: "done", message: saveMessage(user.id, "assistant", job.text) });
      return compact(user);
    }
    // to, co zdazylo sie wyswietlic przed przerwaniem, zostaje w rozmowie
    if (!job.discard && job.text && (code === "stopped" || code === "timeout")) saveMessage(user.id, "assistant", job.text);
    emit({ type: "error", code, error: ERRORS[code] });
  };

  return run()
    .catch((err) => {
      console.error("Asystent: blad odpowiedzi:", redact(err.message));
      emit({ type: "error", code: "failed", error: ERRORS.failed });
    })
    .finally(() => {
      clearTimeout(timer);
      current = null;
    });
}

// przy zamykaniu serwera nie zostawiamy osieroconych procesow
function killAll() {
  stop();
  summarising?.kill("SIGKILL");
}
process.on("exit", killAll);
for (const [signal, exitCode] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.once(signal, () => {
    killAll();
    process.exit(exitCode);
  });
}

module.exports = { ask, stop, reset, busyWith, lastMessages, chat };
