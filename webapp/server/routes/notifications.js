const express = require("express");
const db = require("../db");
const { getCallerNames } = require("../callers");
const { localDate } = require("../time");
const { billingTodo, endingContracts, getContractor } = require("../billing");
const { nfcOverview } = require("./nfc");
const reminders = require("../reminders");

const router = express.Router();

const WHEN_FORMAT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

function shiftDate(iso, deltaDays) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + deltaDays);
  return localDate(d);
}

// statusy, po ktorych stary termin oddzwonienia nikogo juz nie obchodzi
const CLOSED = new Set(["nie", "dopiete", "strona", "zamkniete"]);

// GET /api/notifications?days=N - sprawy zalogowanego usera do dzwonka. Nic nie jest zapisywane:
// liczymy z biezacego stanu, wiec pozycja znika, gdy sprawa jest zalatwiona. groups w kolejnosci
// pilnosci: zalegle telefony (do N dni wstecz) / dzis / jutro / umowy / rachunki / karty; count = liczba na
// dzwonku (zalegle + dzis). Minionych Meetow nie ma - to nie jest zadanie.
router.get("/", (req, res) => {
  const today = localDate();
  const days = Math.min(60, Math.max(1, parseInt(req.query.days, 10) || 14));
  const from = shiftDate(today, -(days - 1));
  const tomorrow = shiftDate(today, 1);
  // powiadomienia sa per osoba: domyslnie tylko leady zalogowanego usera (+ leady bez
  // przypisanego callera, zeby Meet bez "Kto dzwonil" nie zniknal wszystkim). ?caller=X
  // podglada kogos innego, ?all=1 = wszyscy.
  const caller = req.query.all
    ? null
    : req.query.caller && getCallerNames().includes(String(req.query.caller))
    ? String(req.query.caller)
    : req.user.display_name;
  const callerClause = caller ? "AND (leads.caller = ? OR COALESCE(leads.caller, '') = '')" : "";
  const args = caller ? [caller] : [];

  const rows = db
    .prepare(
      `SELECT leads.id, leads.company_name, leads.caller, leads.google_term, leads.callback_when, leads.callback_pinned, leads.interested,
              niches.slug AS niche_slug, niches.name AS niche_name
       FROM leads JOIN niches ON niches.id = leads.niche_id
       WHERE (leads.google_term <> '' OR leads.callback_when <> '') ${callerClause}`
    )
    .all(...args);

  const overdue = [];
  const byDay = { [today]: [], [tomorrow]: [] };
  const bills = [];

  for (const r of rows) {
    const base = {
      app: "coldcall",
      href: `/script.html?leadId=${r.id}`,
      lead_id: r.id,
      company: r.company_name,
      caller: r.caller,
      niche_slug: r.niche_slug,
      niche_name: r.niche_name,
    };

    if (WHEN_FORMAT.test(r.google_term)) {
      const day = r.google_term.slice(0, 10);
      const time = r.google_term.slice(11, 16);
      byDay[day]?.push({ ...base, kind: "meet", time, label: time ? `o ${time}` : "" });
      // SMS potwierdzajacy wysylamy dzien PRZED spotkaniem
      if (day === tomorrow) byDay[today].push({ ...base, kind: "sms", time: "", label: `potwierdź jutrzejszy Meet${time ? ` o ${time}` : ""}` });
    }

    if (WHEN_FORMAT.test(r.callback_when)) {
      const day = r.callback_when.slice(0, 10);
      const time = r.callback_when.length > 10 ? r.callback_when.slice(11, 16) : "";
      const item = { ...base, kind: "callback", time, date: day, label: time ? `o ${time}` : "" };
      if (byDay[day]) byDay[day].push(item);
      else if (day < today && day >= from && (r.callback_pinned || !CLOSED.has(r.interested))) overdue.push({ ...item, label: "" });
    }
  }

  // Wlasne przypomnienia: wisza, dopoki ktos ich nie odhaczy
  const person = caller ? db.prepare("SELECT id FROM users WHERE display_name = ?").get(caller) : null;
  for (const r of reminders.list({ userId: person ? person.id : null, to: tomorrow })) {
    const day = r.when_at.slice(0, 10);
    const time = r.when_at.slice(11);
    const item = { kind: "reminder", id: r.id, time, date: day, company: r.title, label: time ? `o ${time}` : "", niche_name: r.company || "", href: reminders.link(r) };
    if (byDay[day]) byDay[day].push(item);
    else overdue.push(item);
  }

  // Przypominajki z rachunkami (modul Klienci: wystaw / wyslij / czy oplacony) - wisza,
  // dopoki sprawa nie jest zalatwiona; jedna pozycja na klienta. Rachunki wystawia zleceniobiorca, wiec widzi je osoba,
  // ktorej imie zgadza sie z danymi na rachunkach (a gdy sie nie da dopasowac - wszyscy).
  const contractorFirst = (getContractor().full_name || "").trim().split(/\s+/)[0];
  const billOwner = getCallerNames().find((n) => n === contractorFirst);
  if (!billOwner || billOwner === req.user.display_name || req.query.all) {
    const perClient = new Map();
    for (const t of billingTodo(today)) {
      if (!perClient.has(t.client_id)) perClient.set(t.client_id, []);
      perClient.get(t.client_id).push(t);
    }
    for (const [id, list] of perClient) {
      bills.push({
        kind: "bill",
        time: "",
        company: list[0].client_name,
        label: list.length === 1 ? list[0].label : `${list.length} ${list.length < 5 ? "sprawy" : "spraw"} z rachunkami`,
        niche_name: "",
        href: "/kasa.html#rozliczenia",
      });
    }
  }

  const cards = nfcOverview().toProgram.map((p) => ({
    kind: "nfc",
    app: "nfc",
    time: "",
    company: p.name,
    label: "zgodzili się, zrób kartę",
    niche_name: "",
    href: `/reviews.html?nazwa=${encodeURIComponent(p.name)}&pin=${encodeURIComponent(p.ref)}`,
  }));

  const contracts = endingContracts(today).map((c) => ({
    kind: "contract",
    time: "",
    company: c.name,
    label: c.label,
    niche_name: "",
    href: `/klient.html?id=${c.client_id}`,
  }));

  // wlasne przypomnienia przed zwyklymi telefonami, zeby nie zginely pod "Pokaz wszystkie"
  const own = (a, b) => (b.kind === "reminder") - (a.kind === "reminder");
  const byTime = (a, b) => (a.time || "99:99").localeCompare(b.time || "99:99") || own(a, b);
  const groups = [
    { key: "zalegle", label: "Zaległe", items: overdue.sort((a, b) => own(a, b) || b.date.localeCompare(a.date)) },
    { key: "dzis", label: "Dziś", items: byDay[today].sort(byTime) },
    { key: "jutro", label: "Jutro", items: byDay[tomorrow].sort(byTime) },
    { key: "umowy", label: "Kończą się umowy", items: contracts },
    { key: "rachunki", label: "Rachunki", items: bills },
    { key: "karty", label: "Karty NFC", items: cards },
  ].filter((g) => g.items.length);

  res.json({ today, count: overdue.length + byDay[today].length, groups });
});

module.exports = router;
