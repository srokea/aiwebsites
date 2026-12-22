// Logowanie z okienka czatu. Robi je samo Claude Code ("claude auth login") w katalogu tej osoby:
// wypisuje link do strony Claude i czeka na kod. Appka pokazuje link i podaje kod programowi na
// wejscie. Kodu nie zapisuje ani nie loguje, a tokenu, ktory Claude Code za niego dostaje, nie widzi.

const cli = require("./cli");
const { spawn } = require("child_process");

const LINK = /https:\/\/(?:[\w-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)\/\S+/;
const LINK_MS = 20000;
const CODE_MS = 30000;
const IDLE_MS = 15 * 60 * 1000; // tyle czekamy, az ktos wroci z kodem

const waiting = new Map(); // userId -> { child, closed }

function cancel(userId) {
  waiting.get(userId)?.child.kill("SIGKILL");
  waiting.delete(userId);
}

// Zwraca link do strony logowania Claude albo null
function begin(userId) {
  cancel(userId);
  const dirs = cli.userDirs(userId);
  const [file, argv] = cli.command(["auth", "login"]);
  return new Promise((resolve) => {
    const child = spawn(file, argv, { cwd: dirs.work, env: cli.cleanEnv(dirs), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const closed = new Promise((done) => {
      child.on("close", done);
      child.on("error", done);
    });
    const entry = { child, closed };
    waiting.set(userId, entry);
    const idle = setTimeout(() => child.kill("SIGKILL"), IDLE_MS);
    const slow = setTimeout(() => resolve(null), LINK_MS);
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      out = (out + chunk).slice(-8000);
      const link = /\s$/.test(out) || /prompted/.test(out) ? LINK.exec(out) : null; // caly link, nie urwany w polowie
      if (link) resolve(link[0]);
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    closed.then(() => {
      clearTimeout(idle);
      clearTimeout(slow);
      if (waiting.get(userId) === entry) waiting.delete(userId);
      resolve(null);
    });
  });
}

// "none" = nie ma rozpoczetego logowania, "rejected" = Claude nie przyjal kodu, "ok" = zalogowane
async function finish(userId, code) {
  const entry = waiting.get(userId);
  if (!entry) return "none";
  entry.child.stdin.end(`${code}\n`);
  const slow = setTimeout(() => entry.child.kill("SIGKILL"), CODE_MS);
  await entry.closed;
  clearTimeout(slow);
  return (await cli.loggedIn(userId)) ? "ok" : "rejected";
}

process.on("exit", () => [...waiting.keys()].forEach(cancel));

module.exports = { begin, finish, cancel };
