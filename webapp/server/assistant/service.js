// Jedna odpowiedz asystenta: proces CLI, jego zdarzenia i zapis do bazy. Zamkniecie przegladarki
// niczego nie przerywa - odpowiedz konczy sie i zapisuje; przerywa tylko stop() (albo limit czasu).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const cli = require("./cli");
const mcp = require("./mcp");
const { systemPrompt } = require("./prompt");
const { TOOLS, toolLabel } = require("./tools");
const { redact } = require("./redact");

const MAX_PROCESSES = 2;
const timeoutMs = () => Number(process.env.ASSISTANT_TIMEOUT_MS) || 120000;

const ERRORS = {
  auth: "Claude nie przyjął Twojego tokenu. Wygeneruj nowy (claude setup-token) i podłącz konto jeszcze raz.",
  limit: "Skończył się limit na Twoim koncie Claude. Spróbuj później.",
  timeout: "Odpowiedź trwała za długo i ją przerwałem. Spróbuj zapytać prościej.",
  stopped: "Przerwane.",
  failed: "Coś poszło nie tak. Spróbuj jeszcze raz.",
};

const jobs = new Map(); // userId -> job

const account = (userId) => db.prepare("SELECT token_enc, session_id FROM assistant_accounts WHERE user_id = ?").get(userId);
const messageById = (id) => db.prepare("SELECT id, role, text, created_at FROM assistant_messages WHERE id = ?").get(id);

function saveMessage(userId, role, text) {
  const info = db.prepare("INSERT INTO assistant_messages (user_id, role, text) VALUES (?, ?, ?)").run(userId, role, text);
  return messageById(info.lastInsertRowid);
}

const isBusy = (userId) => jobs.has(userId);
const isFull = () => jobs.size >= MAX_PROCESSES;

// discard = nic nie zapisuj (nowa rozmowa / zmiana konta w trakcie odpowiedzi)
function stop(userId, { discard = false } = {}) {
  const job = jobs.get(userId);
  if (!job) return;
  if (discard) job.discard = true;
  job.abort("stopped");
}

function errorCode(text) {
  if (/authentication|unauthorized|invalid (api key|bearer|x-api-key|oauth|token)|oauth token|\b401\b|\/login|not logged in/i.test(text)) return "auth";
  if (/rate.?limit|usage limit|hit your .{0,20}limit|limit reached|\b429\b|billing|credit balance/i.test(text)) return "limit";
  return "failed";
}

// ostatnie wiadomosci z bazy, gdy CLI zaczyna nowa sesje, a rozmowa juz trwa
function history(userId, beforeId) {
  const rows = db
    .prepare("SELECT role, text FROM assistant_messages WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 10")
    .all(userId, beforeId)
    .reverse();
  if (!rows.length) return "";
  const lines = rows.map((r) => `${r.role === "user" ? "Użytkownik" : "Ty"}: ${r.text.slice(0, 1500)}`);
  return `Wcześniejsza rozmowa (dla kontekstu, nie odpowiadaj na nią ponownie):\n${lines.join("\n")}\n\nNowa wiadomość:\n`;
}

// Jedno uruchomienie CLI. Zwraca { code: null | "auth" | ..., missingSession }
function attempt(job, { user, token, prompt, sessionId, resume, port }) {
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
      if (e.type === "system" && e.subtype === "init") {
        if (!job.discard) db.prepare("UPDATE assistant_accounts SET session_id = ? WHERE user_id = ?").run(e.session_id || sessionId, user.id);
      } else if (e.type === "system" && e.subtype === "api_retry") {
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
      const args = cli.buildArgs({ mcpConfig, systemPrompt: redact(systemPrompt(user)), sessionId, resume, tools: TOOLS.map((t) => t.name) });
      child = cli.start({ dirs, token, args });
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
      const missingSession = resume && /no conversation found|session.{0,60}not found/i.test(details);
      const code = errorCode(details);
      if (!missingSession && !job.reason) console.error(`Asystent: CLI zakonczyl sie bledem (${exitCode}, ${code}):`, redact(details).slice(0, 300));
      finish({ code, missingSession });
    });
    if (job.reason) job.kill(); // stop przyszedl w trakcie uruchamiania
  });
}

// Zaklada zadanie od razu (synchronicznie), zeby dwa szybkie zapytania nie przeszly oba.
// emit(obiekt) dostaje linie strumienia; obietnica konczy sie po zapisaniu odpowiedzi.
function ask({ user, token, text, page, port, emit }) {
  const job = {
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
  jobs.set(user.id, job);
  const timer = setTimeout(() => job.abort("timeout"), timeoutMs());

  const run = async () => {
    const userMessage = saveMessage(user.id, "user", text);
    emit({ type: "start", userMessage });

    // strona, na ktorej ktos jest, to kontekst; bez "/" na poczatku CLI nie uzna wiadomosci za komende
    const body = `${page ? `(Jestem teraz na stronie apki: ${page})\n` : text.startsWith("/") ? " " : ""}${text}`;
    let sessionId = account(user.id)?.session_id || "";
    let resume = Boolean(sessionId);
    const fresh = () => {
      sessionId = crypto.randomUUID();
      resume = false;
    };
    if (!resume) fresh();

    let outcome = await attempt(job, { user, token, port, sessionId, resume, prompt: resume ? body : history(user.id, userMessage.id) + body });
    if (outcome.missingSession && !job.reason) {
      fresh();
      outcome = await attempt(job, { user, token, port, sessionId, resume, prompt: history(user.id, userMessage.id) + body });
    }

    const code = job.reason || outcome.code;
    if (!job.discard) {
      db.prepare("UPDATE assistant_accounts SET last_error = ? WHERE user_id = ?").run(code && code !== "stopped" ? code : "", user.id);
    }
    if (!code) {
      if (!job.text && outcome.final) job.delta(outcome.final);
      if (job.discard) return emit({ type: "error", code: "stopped", error: ERRORS.stopped });
      if (!job.text) return emit({ type: "error", code: "failed", error: ERRORS.failed });
      return emit({ type: "done", message: saveMessage(user.id, "assistant", job.text) });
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
      jobs.delete(user.id);
    });
}

// przy zamykaniu serwera nie zostawiamy osieroconych procesow
function killAll() {
  for (const job of jobs.values()) job.abort("stopped");
}
process.on("exit", killAll);
for (const [signal, exitCode] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.once(signal, () => {
    killAll();
    process.exit(exitCode);
  });
}

module.exports = { ask, stop, isBusy, isFull };
