// npm test - podzial pieniedzy i klientow na aplikacje + zgodnosc listy aplikacji front/serwer
process.env.DB_FILE = ":memory:";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const db = require("./db");
const { APPS } = require("./constants");
const { clientApp, moneyByApp } = require("./apps");

test("APP_VIEWS w public/js/api.js to te same aplikacje co APPS w constants.js", () => {
  const front = fs.readFileSync(path.join(__dirname, "../public/js/api.js"), "utf8");
  const views = /const APP_VIEWS = \[([\s\S]*?)\n\];/.exec(front.replace(/\r\n/g, "\n"))[1];
  const got = [...views.matchAll(/value: "(\w+)", label: "([^"]+)", href: "([^"]+)"/g)].map((m) => m.slice(1, 4));
  assert.deepEqual(got, APPS.map((a) => [a.value, a.label, a.href]));
});

test("klient: wybor reczny wygrywa, potem lead = Cold Call, reszta = Inne", () => {
  assert.equal(clientApp({ source: "nfc", lead_id: 1 }), "nfc");
  assert.equal(clientApp({ source: "", lead_id: 1 }), "coldcall");
  assert.equal(clientApp({ source: "", lead_id: null }), "inne");
});

test("Kasa: wpis bez aplikacji idzie za klientem, wybrany recznie zostaje", () => {
  const niche = db.prepare("INSERT INTO niches (name, slug) VALUES ('T', 't')").run().lastInsertRowid;
  const lead = (name) => db.prepare("INSERT INTO leads (niche_id, company_name, interested) VALUES (?, ?, 'dopiete')").run(niche, name).lastInsertRowid;
  const [a, b] = [lead("A"), lead("B")];
  db.prepare("INSERT INTO clients (lead_id, name, source) VALUES (?, 'B', 'nfc')").run(b);
  db.prepare("INSERT INTO clients (name) VALUES ('C')").run();
  const add = db.prepare("INSERT INTO transactions (occurred_on, description, amount_grosze, category, app) VALUES ('2026-12-01', 'x', ?, ?, ?)");
  add.run(10000, "przychod", "nfc");
  add.run(4000, "wydatek", "nfc");
  add.run(5000, "przychod", "");
  const m = moneyByApp();
  assert.deepEqual([m.nfc.income, m.nfc.expense, m.nfc.balance], [100, 40, 60]);
  assert.equal(m.inne.income, 50);
  assert.deepEqual([m.coldcall.clients, m.nfc.clients, m.inne.clients], [1, 1, 1]);
  assert.ok(a);
});
