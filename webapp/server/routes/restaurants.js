const express = require("express");
const db = require("../db");
const { RESTAURANT_STEPS, RESTAURANT_STATUSES } = require("../constants");

const router = express.Router();

// Aplikacja "Restauracje": lokale, ktorym dajemy strone z systemem rezerwacji (rsaas/ w repo).
// Tu jest tylko nasza strona sprawy: na jakim etapie jest lokal i czego brakuje do startu.
// Rezerwacje i goscie zyja w osobnej bazie systemu, tej apki to nie dotyczy.
const STEP_KEYS = RESTAURANT_STEPS.map((s) => s.key);
const clean = (v, max) => String(v ?? "").trim().slice(0, max);

const present = (r) => {
  const done = JSON.parse(r.steps).filter((k) => STEP_KEYS.includes(k));
  const next = RESTAURANT_STEPS.find((s) => !done.includes(s.key));
  return { ...r, steps: done, next: next ? next.label : "" };
};
const listRestaurants = () => db.prepare("SELECT * FROM restaurants ORDER BY id").all().map(present);
const payload = () => ({ items: listRestaurants(), steps: RESTAURANT_STEPS, statuses: RESTAURANT_STATUSES });

// adres trafia do href, wiec tylko http(s); null = zly adres
function cleanUrl(v) {
  const text = clean(v, 300);
  if (!text) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

router.get("/", (req, res) => res.json(payload()));

router.post("/", (req, res) => {
  const name = clean(req.body.name, 120);
  if (!name) return res.status(400).json({ error: "Wpisz nazwę lokalu" });
  db.prepare("INSERT INTO restaurants (name, city) VALUES (?, ?)").run(name, clean(req.body.city, 80));
  res.status(201).json(payload());
});

router.patch("/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM restaurants WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Nie znaleziono lokalu" });
  const b = req.body;
  const next = { ...row };
  if (b.name !== undefined) next.name = clean(b.name, 120);
  if (!next.name) return res.status(400).json({ error: "Lokal musi mieć nazwę" });
  if (b.city !== undefined) next.city = clean(b.city, 80);
  if (b.note !== undefined) next.note = clean(b.note, 2000);
  if (b.status !== undefined) {
    if (!RESTAURANT_STATUSES.some((s) => s.value === b.status)) return res.status(400).json({ error: "Nieznany etap" });
    next.status = b.status;
  }
  for (const key of ["site_url", "panel_url"]) {
    if (b[key] === undefined) continue;
    next[key] = cleanUrl(b[key]);
    if (next[key] === null) return res.status(400).json({ error: "Adres strony wygląda na niepoprawny" });
  }
  if (b.step !== undefined) {
    if (!STEP_KEYS.includes(b.step)) return res.status(400).json({ error: "Nieznany krok" });
    const done = new Set(JSON.parse(row.steps));
    done[b.done ? "add" : "delete"](b.step);
    next.steps = JSON.stringify([...done]);
  }
  db.prepare("UPDATE restaurants SET name = ?, city = ?, status = ?, site_url = ?, panel_url = ?, note = ?, steps = ? WHERE id = ?").run(
    next.name, next.city, next.status, next.site_url, next.panel_url, next.note, next.steps, row.id
  );
  res.json(payload());
});

router.delete("/:id", (req, res) => {
  if (!db.prepare("DELETE FROM restaurants WHERE id = ?").run(req.params.id).changes) return res.status(404).json({ error: "Nie znaleziono lokalu" });
  res.json(payload());
});

module.exports = router;
module.exports.listRestaurants = listRestaurants;
