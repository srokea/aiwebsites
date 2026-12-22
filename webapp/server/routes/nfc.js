const express = require("express");
const db = require("../db");
const { keepPin } = require("./map");
const { refreshStats } = require("./reviews");
const { localDate } = require("../time");

const router = express.Router();

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/gi, "l").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Karta bez skanu przez tyle dni (albo od zalozenia) = warto zajrzec do wlasciciela
const IDLE_DAYS = 21;
const daysSince = (day, today) => Math.round((Date.parse(today) - Date.parse(day)) / 86400000);

function idleCards(cards, today = localDate()) {
  return cards
    .filter((c) => c.active)
    .map((c) => {
      // sa skany, ale nie znamy dnia (licznik sprzed zapisywania dat) - nie zgadujemy
      if (c.scan_count && !c.last_scan_on) return null;
      const days = daysSince(c.last_scan_on || c.created_at.slice(0, 10), today);
      return days >= IDLE_DAYS ? { name: c.business_name, slug: c.slug, days, never: !c.last_scan_on } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.days - a.days);
}

// Ulice, na ktorych zostalo najwiecej nieodwiedzonych firm - propozycja nastepnego obchodu
function nextStreets(points) {
  const left = new Map();
  for (const p of points) if (p.street && p.status === "nieruszone" && !p.last_visited_at) left.set(p.street, (left.get(p.street) || 0) + 1);
  return [...left].map(([street, count]) => ({ street, count })).sort((a, b) => b.count - a.count || a.street.localeCompare(b.street, "pl")).slice(0, 8);
}

// Liczby i listy "co dalej" dla aplikacji Karty NFC (Start, Aplikacje, Statystyki).
// Punkty = te same, ktore widac na mapie: firmy z OSM po odsianiu + leady z niszy.
function nfcOverview() {
  const osm = db
    .prepare("SELECT id, name, category, street AS place, status, notes, caller, last_visited_at FROM map_pins")
    .all()
    .filter(keepPin)
    .map(({ category, ...p }) => ({ ...p, street: p.place, ref: `osm:${p.id}` }));
  const leads = db
    .prepare(
      `SELECT l.id, l.company_name AS name, l.city AS place, lp.status, lp.notes, lp.caller, lp.last_visited_at
       FROM lead_pins lp JOIN leads l ON l.id = lp.lead_id`
    )
    .all()
    .map((p) => ({ ...p, ref: `lead:${p.id}` }));
  const points = [...osm, ...leads];
  const cards = db.prepare("SELECT slug, business_name, active, scan_count, click_count, pin_ref, last_scan_on, created_at FROM review_links").all();
  const haveCard = new Set(cards.flatMap((c) => [c.pin_ref, norm(c.business_name)]).filter(Boolean));

  const newest = (a, b) => String(b.last_visited_at || "").localeCompare(String(a.last_visited_at || ""));
  const byStatus = {};
  for (const p of points) byStatus[p.status] = (byStatus[p.status] || 0) + 1;

  return {
    points: points.length,
    done: points.filter((p) => p.status !== "nieruszone" || p.last_visited_at).length,
    byStatus,
    cards: cards.length,
    activeCards: cards.filter((c) => c.active).length,
    scans: cards.reduce((s, c) => s + c.scan_count, 0),
    clicks: cards.reduce((s, c) => s + c.click_count, 0),
    // nie bylo wlasciciela = trzeba wrocic
    comeback: points.filter((p) => p.status === "brak_wlasciciela").sort((a, b) => -newest(a, b)),
    // firma sie zgodzila, a karty jeszcze nie ma w systemie
    toProgram: points.filter((p) => p.status === "dopiete" && !haveCard.has(p.ref) && !haveCard.has(norm(p.name))).sort(newest),
    idle: idleCards(cards),
    streets: nextStreets(points),
    lastWalk: points.reduce((max, p) => (String(p.last_visited_at || "") > max ? p.last_visited_at : max), "").slice(0, 10),
    recent: points.filter((p) => p.last_visited_at).sort(newest).slice(0, 12),
  };
}

router.get("/", (req, res) => {
  refreshStats().catch(() => {}); // w tle, najwyzej raz na minute; swieze liczby beda przy nastepnym wejsciu
  res.json(nfcOverview());
});

module.exports = router;
module.exports.nfcOverview = nfcOverview;
module.exports.idleCards = idleCards;
module.exports.nextStreets = nextStreets;
