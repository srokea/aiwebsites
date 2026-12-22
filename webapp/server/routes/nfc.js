const express = require("express");
const db = require("../db");
const { keepPin } = require("./map");

const router = express.Router();

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/gi, "l").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Liczby i listy "co dalej" dla aplikacji Karty NFC (Start, Aplikacje, Statystyki).
// Punkty = te same, ktore widac na mapie: firmy z OSM po odsianiu + leady z niszy.
function nfcOverview() {
  const osm = db
    .prepare("SELECT id, name, category, street AS place, status, notes, caller, last_visited_at FROM map_pins")
    .all()
    .filter(keepPin)
    .map(({ category, ...p }) => ({ ...p, ref: `osm:${p.id}` }));
  const leads = db
    .prepare(
      `SELECT l.id, l.company_name AS name, l.city AS place, lp.status, lp.notes, lp.caller, lp.last_visited_at
       FROM lead_pins lp JOIN leads l ON l.id = lp.lead_id`
    )
    .all()
    .map((p) => ({ ...p, ref: `lead:${p.id}` }));
  const points = [...osm, ...leads];
  const cards = db.prepare("SELECT business_name, active, scan_count, click_count, pin_ref FROM review_links").all();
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
    recent: points.filter((p) => p.last_visited_at).sort(newest).slice(0, 12),
  };
}

router.get("/", (req, res) => res.json(nfcOverview()));

module.exports = router;
module.exports.nfcOverview = nfcOverview;
