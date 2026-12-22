// npm test - Baza: lista stron zgodna z folderami klientow, dokumenty istnieja, HTML z .md jest bezpieczny
process.env.DB_FILE = ":memory:";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DOCS, md } = require("./routes/baza");

const APP = path.join(__dirname, "..");
const REPO = path.join(APP, "..");
// sama appka (kontener, kopia testowa) nie ma obok reszty repo
const skip = fs.existsSync(path.join(REPO, "clients")) ? false : "poza repo";
const sites = JSON.parse(fs.readFileSync(path.join(APP, "content/strony.json"), "utf8"));

test("kazdy klient z clients/*/active jest w content/strony.json", { skip }, () => {
  const root = path.join(REPO, "clients");
  const dirs = (p) => (fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);
  const folders = dirs(root).flatMap((n) => dirs(path.join(root, n, "active")).map((c) => `clients/${n}/active/${c}`));
  assert.deepEqual(sites.map((s) => s.folder).sort(), folders.sort());
});

test("dokumenty z listy istnieja w repo", { skip }, () => {
  const missing = DOCS.filter((d) => !fs.existsSync(d.file || path.join(REPO, d.src))).map((d) => d.src || d.file);
  assert.deepEqual(missing, []);
});

test("identyfikatory stron i dokumentow sie nie powtarzaja", () => {
  for (const list of [sites, DOCS]) assert.equal(new Set(list.map((x) => x.id)).size, list.length);
});

test("surowy HTML i linki javascript: z pliku .md nie dzialaja", () => {
  const html = md.parse('<img src=x onerror="alert(1)">\n\n[klik](javascript:alert(1)) i <b>tekst</b>');
  assert.doesNotMatch(html, /<img|<b>|javascript:/);
});
