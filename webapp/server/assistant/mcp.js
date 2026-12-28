// Minimalny serwer MCP "mmates" (JSON-RPC po HTTP) w tym samym procesie co appka. Dostep tylko dla
// uruchomionego przez nas CLI: jednorazowy nonce w adresie, polaczenie z loopbacku i zadnych
// naglowkow przekazania (przed appka stoi tunel, ktory tez laczy sie "lokalnie"). Reszta = 404.

const crypto = require("crypto");
const express = require("express");
const db = require("../db");
const { TOOLS } = require("./tools");
const { redact } = require("./redact");

const sessions = new Map(); // nonce -> userId
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const FORWARD_HEADERS = ["cf-connecting-ip", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "cf-ray"];

function openSession(userId) {
  const nonce = crypto.randomBytes(32).toString("hex");
  sessions.set(nonce, userId);
  return nonce;
}

const closeSession = (nonce) => sessions.delete(nonce);

async function callTool(name, args, user) {
  const tool = TOOLS.find((t) => t.name === name);
  const answer = (text, isError = false) => ({ content: [{ type: "text", text }], isError });
  if (!tool) return answer("Nie ma takiego narzędzia.", true);
  try {
    return answer(redact(JSON.stringify(await tool.run(args || {}, user))));
  } catch (err) {
    if (!err.forClaude) console.error(`Asystent: narzedzie ${tool.name} nie zadzialalo:`, redact(err.message));
    return answer(err.forClaude ? err.message : "Coś poszło nie tak, nie udało się.", true);
  }
}

async function handle(message, user) {
  const { method, params } = message;
  if (method === "initialize") {
    return {
      result: {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "mmates", version: "1.0.0" },
      },
    };
  }
  if (method === "ping") return { result: {} };
  if (method === "tools/list") {
    return { result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } };
  }
  if (method === "tools/call") return { result: await callTool(params?.name, params?.arguments, user) };
  return { error: { code: -32601, message: "Method not found" } };
}

const router = express.Router();

router.use("/:nonce", async (req, res) => {
  const userId = sessions.get(req.params.nonce);
  const forwarded = FORWARD_HEADERS.some((h) => req.headers[h] !== undefined);
  if (!userId || forwarded || !LOOPBACK.has(req.socket.remoteAddress)) return res.status(404).end();
  if (req.method !== "POST") return res.set("Allow", "POST").status(405).end();
  const user = db.prepare("SELECT id, display_name FROM users WHERE id = ?").get(userId);
  const message = req.body;
  if (!user || !message || typeof message.method !== "string") {
    return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
  }
  if (message.id === undefined || message.id === null) return res.status(202).end(); // powiadomienie
  res.json({ jsonrpc: "2.0", id: message.id, ...(await handle(message, user)) });
});

module.exports = { router, openSession, closeSession };
