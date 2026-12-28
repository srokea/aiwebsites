// Atrapa Claude Code CLI do testow (CLAUDE_BIN=server/assistant/fake-claude.cjs). Udaje strumien
// stream-json i naprawde wola narzedzie `dzisiaj` przez MCP z pliku --mcp-config.
// Slowa sterujace w wiadomosci: TEST_AUTH (zly token), TEST_LIMIT (koniec limitu), TEST_WOLNO
// (odpowiada ok. 10 s), TEST_BLAD (wywraca sie), TEST_PRZYPOMNIJ <kiedy> (zapisuje przypomnienie).

const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  console.log("2.1.355 (atrapa)");
  process.exit(0);
}
const configDir = process.env.CLAUDE_CONFIG_DIR;
// logowanie: prawdziwe Claude Code tez trzyma je w tym pliku
const login = path.join(configDir, ".credentials.json");
if (argv[0] === "auth") {
  if (argv[1] === "login") {
    // z okienka przychodzi kod ("zly..." = odrzucony); puste wejscie = test loguje od razu
    console.log("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?atrapa=1");
    process.stdout.write("Paste code here if prompted > ");
    const code = fs.readFileSync(0, "utf8").trim();
    if (code.startsWith("zly")) process.exit(1);
    fs.writeFileSync(login, "{}");
  }
  if (argv[1] === "logout") fs.rmSync(login, { force: true });
  if (argv[1] === "status") console.log(JSON.stringify({ loggedIn: fs.existsSync(login) }, null, 2));
  process.exit(0);
}
const arg = (name) => argv[argv.indexOf(name) + 1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sessionId = "11111111-1111-4111-8111-111111111111";

const out = (event) => process.stdout.write(`${JSON.stringify({ session_id: sessionId, ...event })}\n`);
const stream = (event) => out({ type: "stream_event", event, parent_tool_use_id: null });
const delta = (text) => stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
const result = (text, isError = false) => out({ type: "result", subtype: "success", is_error: isError, result: text });

async function mcpCall(url, method, params, id) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return res.status === 200 ? res.json() : { status: res.status };
}

async function main() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;

  if (arg("--output-format") === "text") {
    fs.writeFileSync(path.join(configDir, "fake-summary.json"), JSON.stringify({ argv, input }));
    console.log("- ustalone: STRESZCZENIE Z ATRAPY");
    return;
  }
  const url = JSON.parse(fs.readFileSync(arg("--mcp-config"), "utf8")).mcpServers.mmates.url;
  const record = { argv, env: process.env, cwd: process.cwd(), input, url };
  const save = () => fs.writeFileSync(path.join(configDir, "fake-last.json"), JSON.stringify(record));
  save();

  // tylko nowa wiadomosc, bez dolozonej historii rozmowy
  const message = input.split(/Nowa wiadomość[^\n]*:\n/).pop();
  out({ type: "system", subtype: "init", tools: [] });
  if (message.includes("TEST_AUTH")) {
    out({ type: "system", subtype: "api_retry", attempt: 1, error_status: 401, error: "authentication_failed" });
    await sleep(3000);
    result("Failed to authenticate. API Error: 401 OAuth access token is invalid.", true);
    process.exitCode = 1;
    return;
  }
  if (message.includes("TEST_LIMIT")) {
    result("You've hit your session limit · resets 5pm", true);
    process.exitCode = 1;
    return;
  }
  if (message.includes("TEST_BLAD")) {
    process.stderr.write("cos sie zepsulo\n");
    process.exitCode = 2;
    return;
  }

  stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  delta("Już ");
  if (message.includes("TEST_WOLNO")) {
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      delta("… ");
    }
  }
  delta("sprawdzam.");

  await mcpCall(url, "initialize", { protocolVersion: "2025-06-18" }, 1);
  stream({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "mcp__mmates__dzisiaj", input: {} } });
  const answer = await mcpCall(url, "tools/call", { name: "dzisiaj", arguments: {} }, 2);
  record.toolResult = answer.result?.content?.[0]?.text || "";
  save();
  const data = record.toolResult ? JSON.parse(record.toolResult) : {};

  const when = /TEST_PRZYPOMNIJ (\S+)/.exec(message)?.[1];
  if (when) {
    const saved = await mcpCall(url, "tools/call", { name: "dodaj_przypomnienie", arguments: { tytul: "Zadzwoń do pana Zmyślonego", kiedy: when } }, 3);
    record.saved = saved.result;
    save();
  }

  stream({ type: "content_block_start", index: 2, content_block: { type: "text", text: "" } });
  // linia rozcieta na dwie porcje - parser po stronie serwera musi ja skleic
  const line = `${JSON.stringify({ type: "stream_event", session_id: sessionId, event: { type: "content_block_delta", index: 2, delta: { type: "text_delta", text: `Zaległe telefony: **${data.zalegle_telefony?.razem ?? "?"}**. ` } } })}\n`;
  process.stdout.write(line.slice(0, 25));
  await sleep(20);
  process.stdout.write(line.slice(25));
  out({ type: "cos_nowego", nieznane: true });
  delta("Szczegóły w [Kalendarzu](/kalendarz.html).");
  result("Szczegóły w [Kalendarzu](/kalendarz.html).");
}

main();
