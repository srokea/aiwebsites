// Jedno szukanie dla calej apki (GET /api/leads/search): leady, klienci i firmy z mapy naraz.
// Najwazniejszy przypadek: ktos wlasnie do nas dzwoni, wiec przy kazdym wyniku jest od razu
// status, ostatnia notatka i umowiony termin.

const db = require("./db");
const { INTERESTED_OPTIONS } = require("./constants");

const status = (value) => {
  const o = INTERESTED_OPTIONS.find((x) => x.value === value);
  return o ? { label: o.label, color: o.color } : null;
};

// Numer porownujemy po 9 ostatnich cyfrach: telefon pokazuje "+48 500 100 200", w bazie bywa "500-100-200"
function parse(q) {
  const digits = q.replace(/\D/g, "");
  const isPhone = digits.length >= 2 && /^[\d\s+()./-]+$/.test(q);
  return { isPhone, digits: digits.slice(-9), text: q.toLowerCase() };
}

function findFirms(query) {
  const q = String(query || "").trim().slice(0, 100);
  if (q.length < 2) return [];
  const { isPhone, digits, text } = parse(q);
  const args = isPhone ? { like: `%${digits}%` } : { like: `%${text.replace(/[\\%_]/g, "\\$&")}%` };
  const match = (...cols) => (isPhone ? "digits_only(x.phone) LIKE @like" : `(${cols.map((c) => `plain(x.${c}) LIKE plain(@like) ESCAPE '\\'`).join(" OR ")})`);

  const leads = db
    .prepare(
      `SELECT x.id, x.company_name, x.city, x.phone, x.interested, x.caller, x.called_at, x.callback_when, x.google_term,
              n.name AS niche_name, n.slug AS niche_slug, c.id AS client_id,
              (SELECT content FROM lead_notes WHERE lead_id = x.id ORDER BY created_at DESC, id DESC LIMIT 1) AS note
         FROM leads x JOIN niches n ON n.id = x.niche_id LEFT JOIN clients c ON c.lead_id = x.id
        WHERE ${match("company_name", "city")}`
    )
    .all(args)
    .map(({ interested, ...l }) => ({
      kind: l.client_id ? "client" : "lead",
      ...l,
      status: l.client_id ? { label: "Klient", color: "#5cb85c" } : status(interested),
      href: l.client_id ? `/klient.html?id=${l.client_id}` : `/script.html?leadId=${l.id}`,
    }));
  const seenLeads = new Set(leads.map((l) => l.id));

  // klient bez leada albo z innym numerem niz w leadzie; owner_name, bo wlasciciel dzwoni jako osoba
  const clients = db
    .prepare(
      `SELECT x.id, x.lead_id, COALESCE(NULLIF(x.name, ''), x.legal_name) AS company_name, x.city, x.phone, x.owner_name, x.niche AS niche_name, x.notes AS note
         FROM clients x WHERE ${match("name", "legal_name", "owner_name", "city")}`
    )
    .all(args)
    .filter((c) => !seenLeads.has(c.lead_id))
    .map((c) => ({ kind: "client", ...c, client_id: c.id, status: { label: "Klient", color: "#5cb85c" }, href: `/klient.html?id=${c.id}` }));

  const pins = db
    .prepare(
      `SELECT x.id, x.name AS company_name, x.address AS city, x.phone, x.status, x.caller, x.last_visited_at AS called_at, x.notes AS note
         FROM map_pins x WHERE ${match("name")}`
    )
    .all(args)
    .map((p) => ({ kind: "pin", ...p, niche_name: "Mapa", status: status(p.status), href: `/mapa.html?punkt=osm:${p.id}` }));

  const plain = (s) => String(s || "").toLowerCase();
  const rank = (r) => (isPhone ? (r.phone.replace(/\D/g, "").endsWith(digits) ? 0 : 1) : plain(r.company_name).startsWith(text) ? 0 : 1);
  const KIND = { client: 0, lead: 1, pin: 2 };
  return [...clients, ...leads, ...pins]
    .sort((a, b) => rank(a) - rank(b) || KIND[a.kind] - KIND[b.kind] || a.company_name.localeCompare(b.company_name, "pl"))
    .slice(0, 20);
}

module.exports = { findFirms };
