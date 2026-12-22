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

test("Do rozliczenia: te same pieniadze raz, a etap zmienia sie z rachunkiem", () => {
  const billing = require("./billing");
  const { settleList } = require("./settle");
  db.exec(`
    INSERT INTO niches (id, name, slug) VALUES (90, 'R', 'r');
    INSERT INTO leads (id, niche_id, company_name, interested) VALUES (90, 90, 'Z umowa', 'dopiete'), (91, 90, 'Bez umowy', 'dopiete');
    INSERT INTO clients (id, lead_id, name, legal_name, address, nip) VALUES (90, 90, 'Z umowa', 'Z umowa Test', 'ul. A 1', '1111111111');
    INSERT INTO contracts (id, client_id, number, signed_on, starts_on, ends_on, status, onetime_grosze, monthly_grosze, sites)
      VALUES (90, 90, '90/2026', '2026-10-01', '2026-10-01', '2027-09-30', 'podpisana', 30000, 10000, '[]');
    INSERT INTO client_dues (lead_id, kind, period, amount_grosze, status) VALUES
      (90, 'onetime', '2026-10', 30000, 'pending'), (90, 'monthly', '2026-10', 10000, 'pending'), (90, 'monthly', '2026-11', 10000, 'pending'),
      (91, 'onetime', '2026-11', 30000, 'pending');
  `);
  const list = (client) => settleList("2026-11-05").filter((r) => r.client === client).map((r) => [r.step, r.kind, r.period, r.amount, r.dues.length]);
  assert.deepEqual(list("Z umowa"), [["issue", "wykonanie_abonament", "2026-10", 400, 2], ["issue", "abonament", "2026-11", 100, 1]]);
  assert.deepEqual(list("Bez umowy"), [["money", "onetime", "2026-11", 300, 1]]);
  const bill = db
    .prepare("INSERT INTO bills (contract_id, number, year, seq, kind, period, issued_on, due_on, total_grosze, items, status) VALUES (90, '1/11/2026', 2026, 1, 'abonament', '2026-11', '2026-11-02', '2026-11-30', 10000, '[]', 'wystawiony')")
    .run().lastInsertRowid;
  assert.deepEqual(list("Z umowa")[1], ["send", "abonament", "2026-11", 100, 1]);
  billing.setBillSent(bill, "2026-11-03");
  assert.deepEqual(list("Z umowa")[1], ["money", "abonament", "2026-11", 100, 1]);
});

test("karty bez ruchu i nastepny obchod", () => {
  const { idleCards, nextStreets } = require("./routes/nfc");
  const { lastScanDay } = require("./routes/reviews");
  const card = (slug, more) => ({ slug, business_name: slug, active: 1, scan_count: 0, last_scan_on: "", created_at: "2026-09-01 10:00:00", ...more });
  const idle = idleCards(
    [
      card("nigdy"),
      card("swieza", { created_at: "2026-12-15 10:00:00" }),
      card("dawno", { scan_count: 5, last_scan_on: "2026-11-20" }),
      card("uzywana", { scan_count: 5, last_scan_on: "2026-12-20" }),
      card("bez-daty", { scan_count: 5 }),
      card("wylaczona", { active: 0 }),
    ],
    "2026-12-22"
  );
  assert.deepEqual(idle.map((c) => [c.slug, c.days, c.never]), [["nigdy", 112, true], ["dawno", 32, false]]);
  assert.equal(lastScanDay({ "2026-12-01": [2, 0], "2026-12-05": [0, 1], smiec: [9, 9] }), "2026-12-01");
  assert.equal(lastScanDay(undefined), "");

  const pin = (street, status = "nieruszone", last_visited_at = null) => ({ street, status, last_visited_at });
  assert.deepEqual(nextStreets([pin("Rynek"), pin("Długa"), pin("Długa"), pin("Długa", "nie"), pin(""), pin("Rynek", "nieruszone", "2026-12-01")]), [{ street: "Długa", count: 2 }, { street: "Rynek", count: 1 }]);
});
