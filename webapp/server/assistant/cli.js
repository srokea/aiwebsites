// Uruchamianie prawdziwego Claude Code (CLI) w trybie "print". Zero shella, wiadomosc idzie przez
// stdin, a srodowisko procesu jest budowane od zera - sekrety serwera (CALENDAR_SECRET, klucze
// API itd.) nie maja jak do niego trafic.

const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

const bin = () => process.env.CLAUDE_BIN || "claude";

// atrapa w testach to plik .js/.cjs - uruchamiamy ja przez node'a
function command(args) {
  const file = bin();
  return /\.(c|m)?js$/i.test(file) ? [process.execPath, [file, ...args]] : [file, args];
}

// Katalog danych: obok bazy (testy moga wskazac ASSISTANT_DIR; przy bazie ":memory:" tez trzeba)
function baseDir() {
  if (process.env.ASSISTANT_DIR) return path.resolve(process.env.ASSISTANT_DIR);
  const db = process.env.DB_FILE;
  const data = db && db !== ":memory:" ? path.dirname(path.resolve(db)) : path.join(__dirname, "..", "..", "data");
  return path.join(data, "assistant");
}

// osobne katalogi na uzytkownika: config (sesje CLI) i work (pusty katalog roboczy)
function userDirs(userId) {
  const root = path.join(baseDir(), `u${Number(userId)}`);
  const dirs = { root, config: path.join(root, "config"), work: path.join(root, "work") };
  fs.mkdirSync(dirs.config, { recursive: true });
  fs.mkdirSync(dirs.work, { recursive: true });
  return dirs;
}

// HOME wskazuje na katalog tej osoby, zeby CLI nie czytal niczego z konta, na ktorym dziala serwer
function cleanEnv(dirs, token) {
  const env = {
    PATH: process.env.PATH || process.env.Path || "",
    HOME: dirs.root,
    USERPROFILE: dirs.root,
    LANG: process.env.LANG || "C.UTF-8",
    CLAUDE_CONFIG_DIR: dirs.config,
    DISABLE_AUTOUPDATER: "1",
    DISABLE_UPDATES: "1",
    DISABLE_TELEMETRY: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  };
  if (process.platform === "win32") {
    for (const key of ["SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "TEMP", "TMP"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    env.APPDATA = path.join(dirs.root, "appdata");
    env.LOCALAPPDATA = path.join(dirs.root, "localappdata");
  }
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

function buildArgs({ mcpConfig, systemPrompt, sessionId, resume, tools }) {
  return [
    "-p",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--model", "sonnet",
    "--effort", "medium",
    "--max-turns", "12",
    "--permission-mode", "dontAsk",
    "--tools", "", // zadnych wbudowanych narzedzi (pliki, shell, siec)
    "--strict-mcp-config",
    "--mcp-config", mcpConfig,
    "--allowedTools", tools.map((name) => `mcp__mmates__${name}`).join(","), // po nazwie, bez wzorcow
    "--setting-sources", "",
    "--disable-slash-commands",
    "--system-prompt", systemPrompt,
    // bez tego przy --resume CLI wysylalby prompt z pierwszej wiadomosci (stara data, stare notatki)
    "--system-prompt-snapshot", "off",
    ...(resume ? ["--resume", sessionId] : ["--session-id", sessionId]),
  ];
}

function start({ dirs, token, args }) {
  const [file, argv] = command(args);
  return spawn(file, argv, { cwd: dirs.work, env: cleanEnv(dirs, token), stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false });
}

// Czy CLI w ogole sie uruchamia. Wynik w pamieci na 10 minut.
let checked = null; // { bin, at, promise }
function installed() {
  if (checked && checked.bin === bin() && Date.now() - checked.at < 10 * 60 * 1000) return checked.promise;
  const promise = new Promise((resolve) => {
    try {
      const dirs = userDirs(0);
      const [file, argv] = command(["--version"]);
      execFile(file, argv, { cwd: dirs.work, env: cleanEnv(dirs), timeout: 20000, windowsHide: true }, (err) => resolve(!err));
    } catch {
      resolve(false);
    }
  });
  checked = { bin: bin(), at: Date.now(), promise };
  return promise;
}

// Dzieli strumien na linie JSON; porcja danych moze uciac linie w polowie, smieci pomijamy
function lineParser(onEvent) {
  let buffer = "";
  const flush = (line) => {
    if (!line.trim()) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event && typeof event === "object") onEvent(event);
  };
  return {
    push(chunk) {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        flush(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    },
    end() {
      flush(buffer);
      buffer = "";
    },
  };
}

module.exports = { userDirs, baseDir, cleanEnv, buildArgs, start, installed, lineParser };
