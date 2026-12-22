const express = require("express");
const fs = require("fs");
const path = require("path");
const { Marked } = require("marked");
const db = require("../db");

const router = express.Router();

// "Baza": strony klientow, pomysly i dokumenty w jednym miejscu. Pliki .md zostaja w repo (jedno
// zrodlo prawdy) - appka je tylko czyta. Lokalnie wprost z repo, na serwerze z webapp/repo/, dokad
// redeploy.sh kopiuje je przed budowaniem obrazu (kontener nie widzi reszty repo).
const APP_ROOT = path.join(__dirname, "..", "..");
const COPY_ROOT = path.join(APP_ROOT, "repo");
const REPO_ROOT = fs.existsSync(COPY_ROOT) ? COPY_ROOT : path.join(APP_ROOT, "..");
const CONTENT = path.join(APP_ROOT, "content");

// Tylko te pliki da sie otworzyc - lista, a nie dowolna sciezka z adresu.
const DOCS = [
  { group: "Zacznij tu", id: "samouczek", title: "Samouczek apki", about: "Co jest gdzie i jak z tego korzystać", file: path.join(CONTENT, "samouczek.md") },
  { group: "Zacznij tu", id: "krok-po-kroku", title: "Praca krok po kroku", about: "Od nowego klienta do działającej strony", src: "docs/KROK-PO-KROKU.md" },
  { group: "Co jest do zrobienia", id: "todo", title: "Lista zadań agencji", about: "Co czeka na nas, a co na klientów", src: "TODO.md" },
  { group: "Co jest do zrobienia", id: "kolejka", title: "Kolejka dla Claude'a", about: "Zadania na wolny limit", src: "docs/KOLEJKA.md" },
  { group: "Co jest do zrobienia", id: "rsaas-todo", title: "Rezerwacje dla restauracji: braki", about: "Alticcio i kolejne restauracje", src: "rsaas/TODO.md" },
  { group: "Co jest do zrobienia", id: "dsaas-todo", title: "System dla dentystów: braki", about: "Perfect Smile", src: "dsaas/TODO.md" },
  { group: "Co sprzedajemy", id: "automatyzacje", title: "Katalog automatyzacji", about: "Co można dołożyć do strony", src: "templates/automations/README.md" },
  { group: "Co sprzedajemy", id: "opinie-google", title: "Opinie Google", about: "Jak działa i jak to wdrożyć", src: "templates/automations/opinie-google/README.md" },
  { group: "Co sprzedajemy", id: "ai-recepcjonistka", title: "AI recepcjonistka", about: "Test głosów i wnioski", src: "docs/AI-RECEPCJONISTKA.md" },
  { group: "Co sprzedajemy", id: "rsaas-funkcje", title: "Rezerwacje: lista funkcji", about: "Co potrafi system dla restauracji", src: "rsaas/FUNKCJE.md" },
  { group: "Strony i wygląd", id: "style", title: "Style stron", about: "Z czego wybieramy wygląd nowej strony", src: "design/STYLES.md" },
  { group: "Strony i wygląd", id: "lekcje", title: "Lekcje z poprawek", about: "Co klienci poprawiali najczęściej", src: "design/dziennik/LEKCJE.md" },
  { group: "Strony i wygląd", id: "snippety", title: "Gotowe klocki", about: "Galeria, mapa, godziny otwarcia", src: "design/SNIPPETS.md" },
  { group: "Jak to działa", id: "zasady", title: "Zasady pracy z Claude'em", about: "Główny plik z zasadami agencji", src: "CLAUDE.md" },
  { group: "Jak to działa", id: "kontekst", title: "O agencji", about: "Model biznesowy i kontekst", src: "docs/AI_WEB_AGENCY_CONTEXT.md" },
  { group: "Jak to działa", id: "webapp", title: "Ta apka od środka", about: "Dla osoby, która ją zmienia", file: path.join(APP_ROOT, "README.md") },
  { group: "Jak to działa", id: "leady", title: "Zbieranie leadów", about: "Scraper z Map Google", src: "leads/README.md" },
  { group: "Jak to działa", id: "rsaas", title: "Rezerwacje: wdrożenie", about: "Jak dodać kolejną restaurację", src: "rsaas/README.md" },
  { group: "Jak to działa", id: "dsaas", title: "System dla dentystów", about: "Jak jest zbudowany", src: "dsaas/README.md" },
  { group: "Jak to działa", id: "przydatne-repo", title: "Przydatne narzędzia z GitHuba", about: "Sprawdzone i odłożone na później", src: "docs/PRZYDATNE-REPO.md" },
];
const IDEAS_SRC = "docs/POMYSLY.md";
const IDEA_STATUSES = ["nowy", "robimy", "zrobione"];

const docPath = (d) => d.file || path.join(REPO_ROOT, d.src);
const readText = (file) => {
  try {
    return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  } catch {
    return null; // plik niedostepny (np. serwer sprzed kopiowania dokumentow)
  }
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Markdown -> HTML bez surowego HTML-a z pliku (jest pokazywany jako tekst). Linki: http(s) w nowej
// karcie, do dokumentow z listy - w appce, reszta (sciezki w repo) zostaje zwyklym tekstem.
const md = new Marked({
  gfm: true,
  renderer: {
    html({ text }) {
      return /^\s*<!--[\s\S]*-->\s*$/.test(text) ? "" : esc(text);
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (/^https?:\/\//i.test(href)) return `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;
      const base = String(href).split("#")[0].replace(/^(\.\.?\/)+/, "");
      const doc = base && DOCS.find((d) => d.src && (d.src === base || d.src.endsWith(`/${base}`)));
      return doc ? `<a href="/baza.html?dok=${doc.id}">${label}</a>` : label;
    },
    image({ text }) {
      return esc(text || "");
    },
  },
});

function ideasFromRepo() {
  const text = readText(path.join(REPO_ROOT, IDEAS_SRC));
  if (!text) return [];
  return text
    .split(/^## /m)
    .slice(1)
    .map((chunk, i) => {
      const nl = chunk.indexOf("\n");
      const body = (nl < 0 ? "" : chunk.slice(nl + 1)).replace(/<!--[\s\S]*?-->/g, "").trim();
      return { id: `repo-${i}`, title: chunk.slice(0, nl < 0 ? undefined : nl).trim(), html: md.parse(body) };
    });
}

const ownIdeas = () => db.prepare("SELECT id, title, note, status, created_by, created_at FROM ideas ORDER BY id DESC").all();

// GET /api/baza - wszystko do zakladek; tresc dokumentu dociaga sie po kliknieciu
router.get("/", (req, res) => {
  const sites = JSON.parse(fs.readFileSync(path.join(CONTENT, "strony.json"), "utf8")).map(({ folder, ...s }) => ({
    ...s,
    img: fs.existsSync(path.join(APP_ROOT, "public", "img", "strony", `${s.id}.webp`)) ? `/img/strony/${s.id}.webp` : "",
  }));
  res.json({
    sites,
    ideas: ownIdeas(),
    repoIdeas: ideasFromRepo(),
    docs: DOCS.filter((d) => fs.existsSync(docPath(d))).map(({ id, group, title, about }) => ({ id, group, title, about })),
    // false = na serwerze nie ma jeszcze kopii dokumentow z repo
    docsReady: fs.existsSync(path.join(REPO_ROOT, IDEAS_SRC)),
  });
});

router.get("/doc/:id", (req, res) => {
  const doc = DOCS.find((d) => d.id === req.params.id);
  const text = doc && readText(docPath(doc));
  if (!text) return res.status(404).json({ error: "Nie ma takiego dokumentu" });
  res.json({ id: doc.id, title: doc.title, src: doc.src || `webapp/${path.relative(APP_ROOT, doc.file).replace(/\\/g, "/")}`, html: md.parse(text) });
});

// ---------- wlasne pomysly, wpisywane w appce ----------
router.post("/ideas", (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: "Wpisz pomysł" });
  const note = String(req.body.note || "").trim().slice(0, 5000);
  db.prepare("INSERT INTO ideas (title, note, created_by) VALUES (?, ?, ?)").run(title, note, req.user?.display_name || "");
  res.status(201).json(ownIdeas());
});

router.patch("/ideas/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM ideas WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Nie znaleziono pomysłu" });
  if (req.body.status !== undefined && !IDEA_STATUSES.includes(req.body.status)) return res.status(400).json({ error: "Nieznany status" });
  const title = req.body.title !== undefined ? String(req.body.title).trim().slice(0, 200) : row.title;
  if (!title) return res.status(400).json({ error: "Pomysł musi mieć nazwę" });
  const note = req.body.note !== undefined ? String(req.body.note).trim().slice(0, 5000) : row.note;
  db.prepare("UPDATE ideas SET title = ?, note = ?, status = ? WHERE id = ?").run(title, note, req.body.status || row.status, row.id);
  res.json(ownIdeas());
});

router.delete("/ideas/:id", (req, res) => {
  const info = db.prepare("DELETE FROM ideas WHERE id = ?").run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: "Nie znaleziono pomysłu" });
  res.json(ownIdeas());
});

module.exports = router;
module.exports.DOCS = DOCS;
module.exports.md = md;
