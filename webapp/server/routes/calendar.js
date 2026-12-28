const express = require("express");
const db = require("../db");
const { getCallerNames } = require("../callers");
const { localDate } = require("../time");
const { CLOSED } = require("../assistant/today");
const reminders = require("../reminders");

const router = express.Router();

const MONTH_FORMAT = /^\d{4}-\d{2}$/;
// google_term: "YYYY-MM-DDTHH:MM"; callback_when: "YYYY-MM-DD" albo (po #8) "YYYY-MM-DDTHH:MM".
// Stare importy miewaja tam wolny tekst - wymagamy wprost prawdziwego formatu daty.
const WHEN_FORMAT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

// GET /api/calendar?month=YYYY-MM - pozycje kalendarza na dany miesiac: Google Meety
// (google_term) i oddzwonienia (callback_when) ze wszystkich nisz oraz przypomnienia. Front sam grupuje po dniu
// i maluje znaczniki (dzien z Meetem = czerwony, oddzwonienie = niebieska kropka).
router.get("/", (req, res) => {
  const month = MONTH_FORMAT.test(req.query.month || "") ? String(req.query.month) : localDate().slice(0, 7);
  const caller = req.query.caller && getCallerNames().includes(String(req.query.caller)) ? String(req.query.caller) : null;
  const callerClause = caller ? "AND leads.caller = ?" : "";
  const params = caller ? [`${month}-%`, caller] : [`${month}-%`];

  const meets = db
    .prepare(
      `SELECT leads.id, leads.company_name, leads.city, leads.caller, leads.google_term AS when_at,
              niches.slug AS niche_slug, niches.name AS niche_name
       FROM leads JOIN niches ON niches.id = leads.niche_id
       WHERE leads.google_term LIKE ? ${callerClause}`
    )
    .all(...params);

  const callbacks = db
    .prepare(
      `SELECT leads.id, leads.company_name, leads.city, leads.caller, leads.callback_when AS when_at,
              (leads.interested IN ${CLOSED} AND NOT leads.callback_pinned) AS closed,
              (SELECT substr(content, 1, 200) FROM lead_notes WHERE lead_id = leads.id ORDER BY id DESC LIMIT 1) AS note,
              niches.slug AS niche_slug, niches.name AS niche_name
       FROM leads JOIN niches ON niches.id = leads.niche_id
       WHERE leads.callback_when LIKE ? ${callerClause}`
    )
    .all(...params);

  const toItem = (kind) => (r) => ({
    kind,
    date: r.when_at.slice(0, 10),
    time: r.when_at.length > 10 ? r.when_at.slice(11, 16) : "",
    lead_id: r.id,
    company: r.company_name,
    city: r.city,
    caller: r.caller,
    note: r.note || "", // najnowsza notatka przy firmie, zeby bylo widac, po co dzwonisz
    niche_slug: r.niche_slug,
    niche_name: r.niche_name,
    closed: Boolean(r.closed), // sprawa zamknieta, wiec stary termin nie jest zalegly
  });

  const person = caller ? db.prepare("SELECT id FROM users WHERE display_name = ?").get(caller) : null;
  const own = reminders.list({ userId: person ? person.id : null, from: `${month}-01`, to: `${month}-31`, done: true }).map((r) => ({
    kind: "reminder",
    id: r.id,
    date: r.when_at.slice(0, 10),
    time: r.when_at.slice(11),
    lead_id: r.company ? r.lead_id : null,
    company: r.title,
    note: r.note,
    caller: r.who || "dla obu",
    niche_name: r.company || "",
    closed: Boolean(r.done_at),
  }));

  const items = [
    ...own,
    ...meets.filter((r) => WHEN_FORMAT.test(r.when_at)).map(toItem("meet")),
    ...callbacks.filter((r) => WHEN_FORMAT.test(r.when_at)).map(toItem("callback")),
  ].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

  res.json({ month, items });
});

module.exports = router;
