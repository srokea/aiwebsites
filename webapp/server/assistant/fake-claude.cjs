// Atrapa Claude Code CLI do testow (CLAUDE_BIN=server/assistant/fake-claude.cjs). Udaje strumien
// stream-json i naprawde wola narzedzie `dzisiaj` przez MCP z pliku --mcp-config.
// Slowa sterujace w wiadomosci: TEST_AUTH (zly token), TEST_LIMIT (koniec limitu), TEST_WOLNO
// (odpowiada ok. 10 s), TEST_BLAD (wywraca sie).

const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  console.log("2.1.355 (atrapa)");
  process.exit(0);
}
const arg = (name) => argv[argv.indexOf(name) + 1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resume = argv.includes("--resume");
const sessionId = resume ? arg("--resume") : arg("--session-id");
const configDir = process.env.CLAUDE_CONFIG_DIR;
const sessionFile = path.join(configDir, `session-${sessionId}`);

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

  if (resume && !fs.existsSync(sessionFile)) {
    process.stderr.write(`No conversation found with session ID: ${sessionId}\n`);
    out({ type: "result", subtype: "error_during_execution", is_error: true, errors: [`No conversation found with session ID: ${sessionId}`] });
    process.exitCode = 1;
    return;
  }
  const url = JSON.parse(fs.readFileSync(arg("--mcp-config"), "utf8")).mcpServers.mmates.url;
  const record = { argv, env: process.env, cwd: process.cwd(), input, url };
  const save = () => fs.writeFileSync(path.join(configDir, "fake-last.json"), JSON.stringify(record));
  save();

  // tylko nowa wiadomosc, bez dolozonej historii rozmowy
  const message = input.split("Nowa wiadomość:\n").pop();
  fs.writeFileSync(sessionFile, "");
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
