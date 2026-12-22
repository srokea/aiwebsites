// Jedyne narzedzia asystenta (serwer MCP "mmates"). Prawie wszystko tylko czyta; zapisac mozna
// wylacznie pomysl (tabela ideas) i notatke asystenta. Kolumny zawsze po nazwie - zadnego SELECT *.

const fs = require("fs");
const path = require("path");
const db = require("../db");
const { localDate } = require("../time");
const { INTERESTED_OPTIONS } = require("../constants");
const { STATS_ELIGIBLE_SQL } = require("../leadStatus");
const { getCallerNames } = require("../callers");
const { summary, pendingDuesList } = require("../finance");
const { moneyByApp } = require("../apps");
const { taxLimits, clientsOverview } = require("../billing");
const { todayData } = require("./today");

const APP_ROOT = path.join(__dirname, "..", "..");
const COPY_ROOT = path.join(APP_ROOT, "repo");
const REPO_ROOT = fs.existsSync(COPY_ROOT) ? COPY_ROOT : path.join(APP_ROOT, "..");

const MAX_DOC = 30000;
const cut = (s, n) => (String(s || "").length > n ? `${String(s).slice(0, n)}…` : String(s || ""));
const statusLabel = (v) => INTERESTED_OPTIONS.find((o) => o.value === v)?.label || v;
const leadLink = (r) => `/niche.html?slug=${encodeURIComponent(r.slug)}&lead=${r.id}`;
const capped = (rows, n, map = (x) => x) => ({ razem: rows.length, lista: rows.slice(0, n).map(map) });
const fail = (message) => {
  throw Object.assign(new Error(message), { forClaude: true });
};

const docsList = () => require("../routes/baza").DOCS;
const docPath = (d) => d.file || path.join(REPO_ROOT, d.src);

const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const text = (description) => ({ type: "string", description });
const int = (description) => ({ type: "integer", description });

const TOOLS = [
  {
    name: "dzisiaj",
    label: "Sprawdzam kalendarz",
    description: "Zaległe i dzisiejsze telefony oraz spotkania, rachunki do zrobienia i liczba dzisiejszych telefonów.",
    inputSchema: obj({ wszystkich: { type: "boolean", description: "true = wszystkich osób, nie tylko pytającej" } }),
    run(args, user) {
      const d = todayData(args.wszystkich ? null : user.display_name);
      const row = ({ slug, id, ...r }) => ({ id, ...r, link: leadLink({ slug, id }) });
      const calledToday = db.prepare(
        `SELECT COUNT(*) c FROM leads WHERE called_at IS NOT NULL AND date(called_at, 'localtime') = date('now', 'localtime')
         AND ${STATS_ELIGIBLE_SQL} AND (@name IS NULL OR caller = @name)`
      );
      return {
        data: d.today,
        czyje: args.wszystkich ? "wszystkich" : user.display_name,
        zalegle_telefony: capped(d.overdueCalls, 20, row),
        telefony_dzis: capped(d.todayCalls, 20, row),
        spotkania_dzis: capped(d.todayMeets, 20, row),
        spotkania_minione_bez_wyniku: capped(d.overdueMeets, 10, row),
        rachunki: capped(d.bills, 20, (b) => ({ klient: b.client_name, co: b.label, zalegle: b.late, link: `/klient.html?id=${b.client_id}` })),
        telefony_wykonane_dzis: { moje: calledToday.get({ name: user.display_name }).c, razem: calledToday.get({ name: null }).c },
      };
    },
  },
  {
    name: "szukaj_firmy",
    label: "Szukam firmy",
    description: "Szuka firmy (leada) po nazwie, mieście albo numerze telefonu. Najwyżej 15 wyników.",
    inputSchema: obj({ tekst: text("Nazwa, miasto albo numer") }, ["tekst"]),
    run(args) {
      const q = String(args.tekst || "").trim().slice(0, 100);
      if (q.length < 2) fail("Podaj co najmniej 2 znaki.");
      const rows = db
        .prepare(
          `SELECT l.id, l.company_name AS firma, l.city AS miasto, l.phone AS telefon, l.interested, l.caller AS kto,
                  n.name AS nisza, n.slug
           FROM leads l JOIN niches n ON n.id = l.niche_id
           WHERE lower(l.company_name) LIKE @like OR lower(l.city) LIKE @like
              OR (@digits <> '' AND digits_only(l.phone) LIKE '%' || @digits || '%')
           ORDER BY l.company_name COLLATE NOCASE LIMIT 15`
        )
        .all({ like: `%${q.toLowerCase()}%`, digits: q.replace(/\D/g, "") });
      return { wyniki: rows.map(({ slug, interested, ...r }) => ({ ...r, status: statusLabel(interested), link: leadLink({ slug, id: r.id }) })) };
    },
  },
  {
    name: "szczegoly_firmy",
    label: "Czytam notatki o firmie",
    description: "Dane jednej firmy: kontakt, status, terminy, notatki i link. id z szukaj_firmy.",
    inputSchema: obj({ id: int("Numer firmy") }, ["id"]),
    run(args) {
      const l = db
        .prepare(
          `SELECT l.id, l.company_name, l.city, l.phone, l.website_url, l.interested, l.answered, l.caller, l.callback_when,
                  l.google_term, l.reminder, l.research_notes, n.name AS nisza, n.slug
           FROM leads l JOIN niches n ON n.id = l.niche_id WHERE l.id = ?`
        )
        .get(Number(args.id) || 0);
      if (!l) fail("Nie ma takiej firmy.");
      const notes = db.prepare("SELECT content, created_at FROM lead_notes WHERE lead_id = ? ORDER BY created_at DESC, id DESC LIMIT 10").all(l.id);
      const client = db.prepare("SELECT id FROM clients WHERE lead_id = ?").get(l.id);
      return {
        id: l.id,
        firma: l.company_name,
        miasto: l.city,
        telefon: l.phone,
        strona_www: l.website_url,
        nisza: l.nisza,
        status: statusLabel(l.interested),
        odebral: l.answered,
        kto_dzwonil: l.caller,
        oddzwonic: l.callback_when,
        spotkanie: l.google_term,
        przypomnienie: cut(l.reminder, 500),
        z_researchu: cut(l.research_notes, 1500),
        notatki: notes.map((x) => ({ data: x.created_at, tresc: cut(x.content, 600) })),
        link: leadLink(l),
        ...(client ? { link_klienta: `/klient.html?id=${client.id}` } : {}),
      };
    },
  },
  {
    name: "statystyki",
    label: "Liczę statystyki",
    description: "Telefony i spotkania z ostatnich N dni (domyślnie 7), razem i na osobę.",
    inputSchema: obj({ dni: int("Ile dni wstecz, 1-365") }),
    run(args) {
      const days = Math.min(365, Math.max(1, Math.trunc(Number(args.dni)) || 7));
      const since = `-${days - 1} days`;
      const count = (where) =>
        db.prepare(`SELECT COUNT(*) c FROM leads WHERE ${where} AND (@name IS NULL OR caller = @name)`);
      const calls = count(`called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL} AND date(called_at, 'localtime') >= date('now', 'localtime', @since)`);
      const meets = count("google_term <> '' AND substr(google_term, 1, 10) BETWEEN date('now', 'localtime', @since) AND date('now', 'localtime')");
      const ahead = count("google_term >= strftime('%Y-%m-%dT%H:%M', 'now', 'localtime') AND @since IS NOT NULL");
      const won = count("interested = 'dopiete' AND dopiete_at IS NOT NULL AND date(dopiete_at, 'localtime') >= date('now', 'localtime', @since)");
      const stats = (name) => ({
        telefony: calls.get({ name, since }).c,
        spotkania_w_tym_okresie: meets.get({ name, since }).c,
        spotkania_przed_nami: ahead.get({ name, since }).c,
        dopieci_klienci: won.get({ name, since }).c,
      });
      return { dni: days, razem: stats(null), osoby: getCallerNames().map((name) => ({ osoba: name, ...stats(name) })), link: "/statystyki.html" };
    },
  },
  {
    name: "nisze",
    label: "Przeglądam nisze",
    description: "Lista nisz z postępem obdzwaniania.",
    inputSchema: obj(),
    run() {
      const rows = db
        .prepare(
          `SELECT n.name AS nisza, n.slug, COUNT(l.id) AS firmy,
                  COALESCE(SUM(${STATS_ELIGIBLE_SQL}), 0) AS do_obdzwonienia,
                  COALESCE(SUM(l.called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}), 0) AS obdzwonione,
                  COALESCE(SUM(l.interested = 'dopiete'), 0) AS dopiete
           FROM niches n LEFT JOIN leads l ON l.niche_id = n.id GROUP BY n.id ORDER BY n.created_at LIMIT 50`
        )
        .all();
      return { nisze: rows.map(({ slug, ...r }) => ({ ...r, link: `/niche.html?slug=${encodeURIComponent(slug)}` })) };
    },
  },
  {
    name: "kasa",
    label: "Zaglądam do Kasy",
    description: "Pieniądze w złotych: bilans, podział na Cold Call i Karty NFC, oczekujące wpłaty i limit podatkowy.",
    inputSchema: obj(),
    run() {
      const bills = db
        .prepare(
          `SELECT b.number AS numer, cl.name AS klient, b.total_grosze / 100.0 AS kwota, b.due_on AS termin,
                  b.sent_on AS wyslany, cl.id AS client_id
           FROM bills b JOIN contracts c ON c.id = b.contract_id JOIN clients cl ON cl.id = c.client_id
           WHERE b.status = 'wystawiony' ORDER BY b.due_on`
        )
        .all();
      // tylko kwoty: daty zwolnienia wynikaja z PESEL-u, wiec ich tu nie ma
      const { year, limit, paid, pending, percent, level } = taxLimits(localDate());
      return {
        podsumowanie: summary(),
        aplikacje: moneyByApp(),
        do_potwierdzenia: capped(pendingDuesList(), 30, (d) => ({ firma: d.company, co: d.label, okres: d.period, kwota: d.amount, aplikacja: d.app })),
        rachunki_nieoplacone: capped(bills, 20, ({ client_id, ...b }) => ({ ...b, link: `/klient.html?id=${client_id}` })),
        limit_podatkowy: { rok: year, limit, oplacone: paid, czeka: pending, procent: percent, poziom: level },
        link: "/kasa.html",
      };
    },
  },
  {
    name: "klienci",
    label: "Przeglądam klientów",
    description: "Lista klientów z umowami i kwotami.",
    inputSchema: obj(),
    run() {
      const o = clientsOverview();
      return {
        abonamenty_miesiecznie: o.monthlySum,
        aktywne_umowy: o.activeCount,
        klienci: capped(o.clients, 60, (c) => ({
          nazwa: c.name,
          miasto: c.city,
          abonament: c.monthly,
          umowa: c.contract && {
            numer: c.contract.number,
            status: c.contract.status,
            od: c.contract.starts_on,
            do: c.contract.ends_on,
            wdrozenie: c.contract.onetime,
            miesiecznie: c.contract.monthly,
          },
          link: `/klient.html?id=${c.id}`,
        })),
        link: "/klienci.html",
      };
    },
  },
  {
    name: "karty_nfc",
    label: "Sprawdzam karty NFC",
    description: "Krótki stan Kart NFC: punkty na mapie, karty, skany, gdzie wrócić i co zaprogramować.",
    inputSchema: obj(),
    run() {
      const o = require("../routes/nfc").nfcOverview();
      const point = (p) => ({ nazwa: p.name, miejsce: p.place, status: p.status, kto: p.caller });
      return {
        punkty: o.points,
        odwiedzone: o.done,
        wg_statusu: o.byStatus,
        karty: o.cards,
        karty_aktywne: o.activeCards,
        skany: o.scans,
        klikniecia: o.clicks,
        wrocic: capped(o.comeback, 10, point),
        do_zaprogramowania: capped(o.toProgram, 10, point),
        ostatnie_wizyty: o.recent.slice(0, 5).map(point),
        link: "/mapa.html",
      };
    },
  },
  {
    name: "dokumenty",
    label: "Przeglądam dokumenty",
    description: "Lista dokumentów agencji z zakładki Baza.",
    inputSchema: obj(),
    run() {
      return {
        dokumenty: docsList()
          .filter((d) => fs.existsSync(docPath(d)))
          .map((d) => ({ id: d.id, tytul: d.title, o_czym: d.about, link: `/baza.html?dok=${d.id}` })),
      };
    },
  },
  {
    name: "czytaj_dokument",
    label: "Czytam dokument",
    description: "Treść dokumentu z listy (narzędzie dokumenty).",
    inputSchema: obj({ id: text("id z listy dokumentów") }, ["id"]),
    run(args) {
      const doc = docsList().find((d) => d.id === String(args.id));
      let body = null;
      try {
        if (doc) body = fs.readFileSync(docPath(doc), "utf8");
      } catch {
        body = null;
      }
      if (body === null) fail("Nie ma takiego dokumentu.");
      return { tytul: doc.title, uciete: body.length > MAX_DOC, tresc: body.slice(0, MAX_DOC) };
    },
  },
  {
    name: "pomysly",
    label: "Czytam pomysły",
    description: "Pomysły zapisane w apce (Baza, Pomysły).",
    inputSchema: obj(),
    run() {
      const rows = db.prepare("SELECT id, title, note, status, created_by, created_at FROM ideas ORDER BY id DESC LIMIT 50").all();
      return { pomysly: rows.map((r) => ({ id: r.id, tytul: r.title, opis: cut(r.note, 600), status: r.status, kto: r.created_by, kiedy: r.created_at })) };
    },
  },
  {
    name: "dodaj_pomysl",
    label: "Zapisuję pomysł",
    description: "Dopisuje pomysł do Bazy. Tylko gdy użytkownik o to prosi.",
    inputSchema: obj({ tytul: text("Krótka nazwa"), opis: text("Szczegóły") }, ["tytul"]),
    run(args, user) {
      const title = String(args.tytul || "").trim().slice(0, 200);
      if (!title) fail("Pomysł musi mieć nazwę.");
      const note = String(args.opis || "").trim().slice(0, 5000);
      const info = db.prepare("INSERT INTO ideas (title, note, created_by) VALUES (?, ?, ?)").run(title, note, user.display_name);
      return { zapisane: true, id: info.lastInsertRowid, link: "/baza.html" };
    },
  },
  {
    name: "zapamietaj",
    label: "Zapamiętuję",
    description: "Zapisuje krótką notatkę, którą będziesz widzieć w kolejnych rozmowach z tą osobą.",
    inputSchema: obj({ tekst: text("Co zapamiętać, jedno zdanie") }, ["tekst"]),
    run(args, user) {
      const value = String(args.tekst || "").trim().slice(0, 500);
      if (!value) fail("Nie ma czego zapamiętać.");
      const count = db.prepare("SELECT COUNT(*) c FROM assistant_notes WHERE user_id = ?").get(user.id).c;
      if (count >= 50) fail("Jest już 50 notatek. Najpierw usuń niepotrzebne.");
      const info = db.prepare("INSERT INTO assistant_notes (user_id, text) VALUES (?, ?)").run(user.id, value);
      return { zapisane: true, id: info.lastInsertRowid };
    },
  },
  {
    name: "zapomnij",
    label: "Usuwam notatkę",
    description: "Usuwa zapamiętaną notatkę tej osoby.",
    inputSchema: obj({ id: int("Numer notatki") }, ["id"]),
    run(args, user) {
      const info = db.prepare("DELETE FROM assistant_notes WHERE id = ? AND user_id = ?").run(Number(args.id) || 0, user.id);
      if (!info.changes) fail("Nie ma takiej notatki.");
      return { usuniete: true };
    },
  },
];

// "mcp__mmates__kasa" -> "Zaglądam do Kasy"
function toolLabel(name) {
  return TOOLS.find((t) => t.name === String(name).replace(/^mcp__mmates__/, ""))?.label || "Sprawdzam w apce";
}

module.exports = { TOOLS, toolLabel };
