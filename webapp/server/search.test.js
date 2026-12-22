// npm test - szukanie "kto do nas dzwoni", konczace sie umowy i to, czym Claude zagaduje na wejsciu
process.env.DB_FILE = ":memory:";

const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("./db");
const { findFirms } = require("./search");
const { endingContracts } = require("./billing");
const { hint, dayBrief } = require("./assistant/today");

db.exec(`
  INSERT INTO niches (id, name, slug) VALUES (1, 'Fryzjerzy', 'fryzjerzy');
  INSERT INTO leads (id, niche_id, company_name, city, phone, interested, caller, callback_when) VALUES
    (1, 1, 'Salon Żaneta', 'Łódź', '500-100-200', 'oczekiwanie', 'Ola', '2026-12-10'),
    (2, 1, 'Studio 5', 'Opoczno', '601 555 666', 'dopiete', 'Ola', ''),
    (3, 1, 'Studio 100%', 'Opoczno', '602 111 222', 'nie', 'Ola', '');
  INSERT INTO lead_notes (lead_id, content, created_at) VALUES (1, 'stara', '2026-12-01 10:00:00'), (1, 'prosi o telefon po 14', '2026-12-02 10:00:00');
  INSERT INTO clients (id, lead_id, name, owner_name, phone) VALUES (1, 2, 'Studio 5', 'Anna Zmyślona', '700 800 900'), (2, NULL, 'Bez leada', '', '');
  INSERT INTO map_pins (id, osm_id, name, lat, lng, phone) VALUES (7, 'node/7', 'Kawiarnia Rynek', 51, 19, '+48 44 123 45 67');
`);
const names = (q) => findFirms(q).map((r) => r.company_name);

test("numer z +48, spacjami i myslnikami trafia w te sama firme, z notatka i terminem", () => {
  for (const q of ["500100200", "+48 500 100 200", "500-100-200", "100 200"]) assert.deepEqual(names(q), ["Salon Żaneta"], q);
  const [r] = findFirms("500100200");
  assert.deepEqual([r.note, r.callback_when, r.status.label, r.href], ["prosi o telefon po 14", "2026-12-10", "Oczekiwanie", "/script.html?leadId=1"]);
  assert.deepEqual(names("44 123 45 67"), ["Kawiarnia Rynek"]);
  assert.equal(findFirms("441234567")[0].href, "/mapa.html?punkt=osm:7");
});

test("nazwa bez polskich liter, cyfra w nazwie, znak % i klient po wlascicielu lub drugim numerze", () => {
  assert.deepEqual(names("zaneta"), ["Salon Żaneta"]);
  assert.deepEqual(names("LODZ"), ["Salon Żaneta"]);
  assert.deepEqual(names("studio 5"), ["Studio 5"]);
  assert.deepEqual(names("100%"), ["Studio 100%"]);
  for (const q of ["anna", "700800900", "studio 5"]) assert.equal(findFirms(q)[0].href, "/klient.html?id=1", q);
  assert.deepEqual(names("x"), []);
});

test("umowa przypomina o sobie 60 dni przed koncem i milknie, gdy jest nowsza", () => {
  const add = (client, number, starts, ends, status = "podpisana") =>
    db.prepare("INSERT INTO contracts (client_id, number, signed_on, starts_on, ends_on, status, monthly_grosze) VALUES (?, ?, ?, ?, ?, ?, 10000)").run(client, number, starts, starts, ends, status);
  add(1, "1/2026", "2026-01-15", "2027-01-05");
  add(2, "2/2026", "2026-01-15", "2027-06-30");
  assert.deepEqual(endingContracts("2026-12-22").map((c) => [c.name, c.days, c.label, c.monthly, c.urgent]), [["Studio 5", 14, "kończy się za 14 dni", 100, true]]);
  assert.deepEqual(endingContracts("2026-10-01"), []);
  assert.equal(endingContracts("2027-01-10")[0].label, "skończyła się 5 dni temu");
  assert.deepEqual(endingContracts("2027-03-01"), []);

  assert.match(hint("Ola", "2026-12-22T09:00").text, /^Umowa z firmą Studio 5 kończy się za 14 dni\..*1 zaległy telefon/);
  add(1, "3/2026", "2027-01-06", "2028-01-05", "podpisana");
  assert.deepEqual(endingContracts("2026-12-22"), []);
});

test("Claude zagaduje tym, co najwazniejsze: Meet dzis, wynik po Meecie, Meet jutro", () => {
  const meet = db.prepare("UPDATE leads SET google_term = ?, interested = 'google_meet' WHERE id = 1");
  assert.match(hint("Ola", "2026-12-22T09:00").text, /^Ola, na dziś: 1 zaległy telefon/);
  meet.run("2026-12-22T14:00");
  assert.match(hint("Ola", "2026-12-22T09:00").text, /^Ola, dziś ważny dzień! Meet z firmą Salon Żaneta o 14:00\. Trzeba to domknąć\./);
  assert.match(hint("Ola", "2026-12-22T15:30").text, /^I jak poszło z firmą Salon Żaneta\?/);
  assert.match(hint("Ola", "2026-12-21T09:00").text, /^Jutro Meet z firmą Salon Żaneta o 14:00\./);
  assert.doesNotMatch(hint("Kuba", "2026-12-22T09:00")?.text || "", /Żaneta/);
  assert.equal(typeof dayBrief("Ola"), "string");
});
