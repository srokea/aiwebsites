// Podlaczenie konta Claude do czatu w appce. Uruchamia zwykle logowanie Claude Code w katalogu
// wybranej osoby: program pokazuje link, logujesz sie na stronie Claude i wklejasz kod, ktory ona poda.
// Appka nie widzi hasla ani tokenu. Kazdy loguje sie na WLASNE konto (jednej subskrypcji nie wolno dzielic).
//
// Uzycie na serwerze:  docker exec -it callcenter npm run -s claude-login [-- <login w appce>]

const { spawnSync } = require("child_process");
const readline = require("readline/promises");
const db = require("../db");
const cli = require("../assistant/cli");

async function main() {
  const users = db.prepare("SELECT id, username, display_name FROM users ORDER BY id").all();
  let pick = process.argv[2];
  if (!pick) {
    console.log("\nKto się loguje do Claude?\n");
    users.forEach((u, i) => console.log(`  ${i + 1}. ${u.display_name}`));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    pick = (await rl.question("\nWpisz numer i Enter: ")).trim();
    rl.close();
  }
  const user = users.find((u) => u.username === pick) || users[Number(pick) - 1];
  if (!user) throw new Error("Nie ma takiej osoby.");

  console.log(`\n${user.display_name}: otwórz link poniżej, zaloguj się na SWOJE konto Claude i wklej tu kod ze strony.\n`);
  const dirs = cli.userDirs(user.id);
  const [file, argv] = cli.command(["auth", "login"]);
  const env = { ...cli.cleanEnv(dirs), TERM: process.env.TERM || "xterm-256color" };
  spawnSync(file, argv, { cwd: dirs.work, env, stdio: "inherit" });
  if (!(await cli.loggedIn(user.id))) throw new Error("Logowanie nie doszło do końca. Uruchom to jeszcze raz.");
  console.log(`\nGotowe, ${user.display_name}. Czat w apce już działa.`);
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exitCode = 1;
});
