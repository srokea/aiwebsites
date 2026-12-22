// npm test - pliki od scrapera (scripts/leady.mjs): znaczki sprawdzenia i dokladanie do niszy bez powtorek
process.env.DB_FILE = ":memory:";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const db = require("./db");

db.exec(`
  INSERT INTO niches (id, name, slug) VALUES (1, 'Fryzjerzy', 'fryzjerzy'), (2, 'Inna', 'inna');
  INSERT INTO leads (niche_id, company_name, city, phone, quality, interested) VALUES
    (2, 'Salon Zmyślony', 'Rozprza', '500-100-200', '3', 'oczekiwanie'),
    (1, 'Bez Numeru', 'Łódź', '', '2', 'nieruszone');
`);

const app = express();
app.use("/api/niches", require("./routes/niches"));
const listening = new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
test.after(async () => { const s = await listening; s.close(); s.closeAllConnections(); });

const send = async (slug, csv) => {
  const fd = new FormData();
  fd.append("file", new Blob([csv]), "import.csv");
  const res = await fetch(`http://127.0.0.1:${(await listening).address().port}/api/niches/${slug}/import`, { method: "POST", body: fd });
  return { status: res.status, body: await res.json() };
};
const CSV = `\uFEFFFirma,Miasto,Telefon,Jakość,Instagram,Sprawdzone
Inna nazwa,Rozprza,+48 500 100 200,4,,claude
Bez numeru,Lodz,600 000 001,4,,claude
Nowy,Rozprza,600 000 002,4,https://www.instagram.com/nowy/,claude
Nowy drugi raz,Rozprza,600000002,1,,
Niepewny,Rozprza,600 000 003,2,,niepewne
Poprawiony,Rozprza,600 000 004,2,,ręcznie
Dziwny,Rozprza,600 000 005,2,,cokolwiek`;

test("dokladanie pomija firmy, ktore juz sa (numer w innej niszy, nazwa i miasto, powtorka w pliku), i niczego w nich nie zmienia", async () => {
  const { status, body } = await send("fryzjerzy", CSV);
  assert.deepEqual([status, body], [201, { added: 4, skipped: 3 }]);
  const old = db.prepare("SELECT company_name, quality, interested, social_check FROM leads WHERE niche_id = 2").all();
  assert.deepEqual(old, [{ company_name: "Salon Zmyślony", quality: "3", interested: "oczekiwanie", social_check: "" }]);
  assert.deepEqual((await send("fryzjerzy", CSV)).body, { added: 0, skipped: 7 });
});

test("kolumna Sprawdzone ustawia zolty znaczek, kolko albo niebieski", () => {
  const rows = db.prepare("SELECT company_name n, social_check c, social_verified v, tag_instagram ig FROM leads WHERE niche_id = 1 AND phone != '' ORDER BY id").all();
  assert.deepEqual(rows, [
    { n: "Nowy", c: "claude", v: 0, ig: 1 },
    { n: "Niepewny", c: "niepewne", v: 0, ig: 0 },
    { n: "Poprawiony", c: "", v: 1, ig: 0 },
    { n: "Dziwny", c: "", v: 0, ig: 0 },
  ]);
});

test("zly plik i nieznana nisza daja zrozumialy blad", async () => {
  assert.equal((await send("nie-ma", CSV)).status, 404);
  assert.equal((await send("fryzjerzy", "Firma,Miasto")).status, 400);
});
