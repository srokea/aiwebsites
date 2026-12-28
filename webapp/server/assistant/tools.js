// Jedyne narzedzia asystenta (serwer MCP "mmates"). Czyta cala apke, a zapisuje: przypomnienia,
// termin/status/notatke firmy i pomysl. Nie rusza pieniedzy, umow i niczego nie kasuje poza
// przypomnieniami. Kolumny zawsze po nazwie - zadnego SELECT *.

const fs = require("fs");
const path = require("path");
const db = require("../db");
const { localDate } = require("../time");
const { INTERESTED_OPTIONS } = require("../constants");
const { STATS_ELIGIBLE_SQL } = require("../leadStatus");
const { getCallerNames } = require("../callers");
const { summary, pendingDuesList } = require("../finance");
const { moneyByApp } = require("../apps");
const { taxLimits, clientsOverview, endingContracts } = require("../billing");
const { todayData } = require("./today");
const reminders = require("../reminders");
const calendarSync = require("../calendarSync");
const { findFirms } = require("../search");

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

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value, fallback) => {
  if (value === undefined || value === "") return fallback;
  if (!DAY.test(String(value)) || !reminders.isWhen(String(value))) fail("Data musi być w formacie RRRR-MM-DD.");
  return String(value);
};
const weekday = (when) => new Date(`${when.slice(0, 10)}T12:00:00`).toLocaleDateString("pl-PL", { weekday: "long" });
const reminderRow = (r) => ({
  id: r.id,
  co: r.title,
  kiedy: r.when_at,
  dzien_tygodnia: weekday(r.when_at),
  dla: r.who || "obu osób",
  ...(r.duration_min ? { trwa_minut: r.duration_min } : {}),
  ...(r.note ? { opis: cut(r.note, 600) } : {}),
  ...(r.company ? { firma: r.company, telefon: r.phone } : {}),
  ...(r.done_at ? { zrobione: true } : {}),
  link: reminders.link(r),
});

// Zapis ma od razu trafic do iCloud, a Claude ma powiedziec prawde, czy trafil i do kogo
async function icloud(flush) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, 15000)));
  const done = await Promise.race([flush.catch(() => null), late]);
  clearTimeout(timer);
  if (!done) return "iCloud jeszcze nie odpowiedział, apka spróbuje sama w ciągu 10 minut";
  if (!done.connected) return "nikt nie ma połączonego kalendarza iCloud (można to zrobić w Kalendarzu)";
  if (done.actions.some((a) => a.action === "error")) return "nie udało się teraz zapisać w iCloud, apka spróbuje sama w ciągu 10 minut";
  const names = done.inCalendars.map((x) => x.name);
  return names.length ? `jest w kalendarzu iCloud: ${names.join(", ")}` : "nie ma tego w iCloud: ta osoba nie połączyła swojego kalendarza (można to zrobić w Kalendarzu)";
}
// "ja" albo nic = pytajacy, "obaj" = oboje, imie = ta osoba
function whoFor(value, user) {
  const v = String(value || "").trim().toLowerCase();
  if (!v || v === "ja") return user.display_name;
  if (["obaj", "oboje", "my"].includes(v)) return "";
  return getCallerNames().find((n) => n.toLowerCase() === v) || fail(`Nie ma takiej osoby. Są: ${getCallerNames().join(", ")}.`);
}

const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const text = (description) => ({ type: "string", description });
const int = (description) => ({ type: "integer", description });

const TOOLS = [
  {
    name: "dzisiaj",
    label: "Sprawdzam kalendarz",
    description: "Zaległe i dzisiejsze telefony i przypomnienia, spotkania dziś i jutro, kończące się umowy, rachunki do zrobienia i liczba dzisiejszych telefonów.",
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
        przypomnienia_zalegle: capped(d.overdueReminders, 20, reminderRow),
        przypomnienia_dzis: capped(d.todayReminders, 20, reminderRow),
        spotkania_dzis: capped(d.todayMeets, 20, row),
        spotkania_jutro: capped(d.tomorrowMeets, 20, row),
        spotkania_minione_bez_wyniku: capped(d.overdueMeets, 10, row),
        rachunki: capped(d.bills, 20, (b) => ({ klient: b.client_name, co: b.label, zalegle: b.late, link: `/klient.html?id=${b.client_id}` })),
        konczace_sie_umowy: capped(endingContracts(), 20, (c) => ({ klient: c.name, umowa: c.number, kiedy: c.label, do: c.ends_on, miesiecznie: c.monthly, link: `/klient.html?id=${c.client_id}` })),
        telefony_wykonane_dzis: { moje: calledToday.get({ name: user.display_name }).c, razem: calledToday.get({ name: null }).c },
      };
    },
  },
  {
    name: "szukaj_firmy",
    label: "Szukam firmy",
    description: "Szuka po nazwie, właścicielu, mieście albo numerze telefonu w leadach, klientach i firmach z mapy. id leada przydaje się w szczegoly_firmy i zmien_firme.",
    inputSchema: obj({ tekst: text("Nazwa, osoba, miasto albo numer") }, ["tekst"]),
    run(args) {
      const q = String(args.tekst || "").trim().slice(0, 100);
      if (q.length < 2) fail("Podaj co najmniej 2 znaki.");
      const kinds = { lead: "lead", client: "klient", pin: "firma z mapy" };
      return capped(findFirms(q), 20, (r) => ({
        rodzaj: kinds[r.kind],
        ...(r.niche_slug || r.lead_id ? { id_firmy: r.niche_slug ? r.id : r.lead_id } : {}), // niche_slug maja tylko wiersze z leadow
        ...(r.client_id ? { id_klienta: r.client_id } : {}),
        firma: r.company_name,
        miasto: r.city,
        telefon: r.phone,
        kto: r.caller,
        nisza: r.niche_name,
        status: r.status?.label,
        oddzwonic: r.callback_when,
        spotkanie: r.google_term,
        ostatnia_notatka: cut(r.note, 300),
        link: r.href,
      }));
    },
  },
  {
    name: "lista_firm",
    label: "Przeglądam leady",
    description: "Lista leadów z Cold Call według filtrów, od najwyższej oceny. Najwyżej 50 naraz, 'razem' mówi, ile ich jest.",
    inputSchema: obj({
      nisza: text("Część nazwy niszy"),
      miasto: text("Część nazwy miasta"),
      status: { type: "string", enum: INTERESTED_OPTIONS.map((o) => o.label), description: "Status rozmowy" },
      kto: text("Imię osoby, która dzwoni"),
      ocena: { type: "string", enum: ["0", "1", "2", "3", "4", "5", "6"], description: "4 = najlepszy lead bez strony, 5 = ma Booksy, 6 = ma już stronę" },
      do_obdzwonienia: { type: "boolean", description: "true = tylko te, do których jeszcze trzeba zadzwonić" },
      pomin: int("Ile pierwszych pominąć (kolejna strona wyników)"),
    }),
    run(args) {
      const status = args.status ? INTERESTED_OPTIONS.find((o) => o.label === args.status)?.value || fail("Nie ma takiego statusu.") : "";
      const p = { nisza: `%${args.nisza || ""}%`, miasto: `%${args.miasto || ""}%`, status, kto: args.kto || "", ocena: args.ocena || "", todo: args.do_obdzwonienia ? 1 : 0 };
      const where = `plain(n.name) LIKE plain(@nisza) AND plain(l.city) LIKE plain(@miasto) AND (@status = '' OR l.interested = @status)
        AND (@kto = '' OR l.caller = @kto) AND (@ocena = '' OR l.quality = @ocena)
        AND (@todo = 0 OR (l.called_at IS NULL AND ${STATS_ELIGIBLE_SQL.replace(/quality/g, "l.quality")}))`;
      const from = "FROM leads l JOIN niches n ON n.id = l.niche_id";
      const rows = db
        .prepare(
          `SELECT l.id AS id_firmy, l.company_name AS firma, l.city AS miasto, l.phone AS telefon, l.quality AS ocena, l.interested, l.caller AS kto,
                  l.callback_when AS oddzwonic, l.google_term AS spotkanie, n.name AS nisza
           ${from} WHERE ${where} ORDER BY l.quality DESC, l.id LIMIT 50 OFFSET @offset`
        )
        .all({ ...p, offset: Math.max(0, Math.trunc(Number(args.pomin)) || 0) });
      return {
        razem: db.prepare(`SELECT COUNT(*) c ${from} WHERE ${where}`).get(p).c,
        lista: rows.map(({ interested, ...r }) => ({ ...r, status: statusLabel(interested), link: `/script.html?leadId=${r.id_firmy}` })),
      };
    },
  },
  {
    name: "szczegoly_firmy",
    label: "Czytam notatki o firmie",
    description: "Dane jednego leada: kontakt, status, terminy, notatki i link. id to id_firmy z szukaj_firmy albo lista_firm.",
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
    description: "Pieniądze w złotych: bilans, podział na aplikacje, oczekujące wpłaty i limit podatkowy.",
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
    name: "szczegoly_klienta",
    label: "Czytam kartę klienta",
    description: "Karta jednego klienta: kontakt, notatki, umowy i rachunki. id to id_klienta z szukaj_firmy albo numer z linku /klient.html?id=.",
    inputSchema: obj({ id: int("Numer klienta") }, ["id"]),
    run(args) {
      const c = db.prepare("SELECT id, name, legal_name, owner_name, phone, email, city, address, nip, niche, notes FROM clients WHERE id = ?").get(Number(args.id) || 0);
      if (!c) fail("Nie ma takiego klienta.");
      const contracts = db
        .prepare(
          `SELECT id, number AS numer, status, signed_on AS podpisana, starts_on AS od, ends_on AS do, onetime_grosze / 100.0 AS wdrozenie,
                  monthly_grosze / 100.0 AS miesiecznie, sites AS strony, notes AS notatki FROM contracts WHERE client_id = ? ORDER BY id DESC`
        )
        .all(c.id);
      const bills = db.prepare(
        `SELECT number AS numer, issued_on AS wystawiony, period AS okres, total_grosze / 100.0 AS kwota, due_on AS termin, status, paid_on AS oplacony
         FROM bills WHERE contract_id = ? ORDER BY id DESC LIMIT 24`
      );
      return {
        nazwa: c.name, pelna_nazwa: c.legal_name, wlasciciel: c.owner_name, telefon: c.phone, mail: c.email, miasto: c.city, adres_firmy: c.address, nip: c.nip,
        branza: c.niche, notatki: cut(c.notes, 2000),
        umowy: contracts.map(({ id, notatki, ...u }) => ({ ...u, notatki: cut(notatki, 1000), rachunki: bills.all(id) })),
        link: `/klient.html?id=${c.id}`,
      };
    },
  },
  {
    name: "wpisy_w_kasie",
    label: "Przeglądam wpisy w Kasie",
    description: "Pojedyncze wpłaty i wydatki w złotych (wydatek ma minus) z wybranego okresu, najnowsze pierwsze.",
    inputSchema: obj({ od: text("RRRR-MM-DD"), do: text("RRRR-MM-DD"), tekst: text("Szukaj w opisie") }),
    run(args) {
      const rows = db
        .prepare(
          `SELECT occurred_on AS data, description AS opis, amount_grosze / 100.0 AS kwota, category AS kategoria, created_by AS dodal
           FROM transactions WHERE occurred_on >= @from AND occurred_on <= @to AND plain(description) LIKE plain(@text) ORDER BY occurred_on DESC, id DESC`
        )
        .all({ from: day(args.od, "0000-00-00"), to: day(args.do, "9999-12-31"), text: `%${args.tekst || ""}%` });
      const sum = (f) => Math.round(rows.filter(f).reduce((n, r) => n + r.kwota * 100, 0)) / 100;
      return { wplywy: sum((r) => r.kwota > 0), wydatki: sum((r) => r.kwota < 0), ...capped(rows, 100), link: "/kasa.html" };
    },
  },
  {
    name: "kalendarz",
    label: "Sprawdzam kalendarz",
    description: "Wszystko w kalendarzu między dwoma dniami: spotkania Meet, telefony do oddzwonienia i przypomnienia.",
    inputSchema: obj({ od: text("RRRR-MM-DD, domyślnie dziś"), do: text("RRRR-MM-DD, domyślnie 14 dni od początku"), wszystkich: { type: "boolean", description: "true = obu osób, nie tylko pytającej" } }),
    run(args, user) {
      const from = day(args.od, localDate());
      const after = new Date(`${from}T12:00:00`);
      after.setDate(after.getDate() + 14);
      const to = day(args.do, localDate(after));
      const name = args.wszystkich ? null : user.display_name;
      const leads = (field) =>
        db
          .prepare(
            `SELECT l.id AS id_firmy, l.company_name AS firma, l.city AS miasto, l.phone AS telefon, l.caller AS kto, l.${field} AS kiedy, l.interested
             FROM leads l WHERE substr(l.${field}, 1, 10) BETWEEN @from AND @to AND (@name IS NULL OR l.caller = @name OR l.caller = '') ORDER BY l.${field}`
          )
          .all({ from, to, name })
          .filter((r) => reminders.isWhen(r.kiedy));
      const row = ({ interested, ...r }) => ({ ...r, dzien_tygodnia: weekday(r.kiedy), status: statusLabel(interested), link: `/script.html?leadId=${r.id_firmy}` });
      return {
        od: from,
        do: to,
        spotkania: capped(leads("google_term"), 40, row),
        telefony: capped(leads("callback_when"), 40, row),
        przypomnienia: capped(reminders.list({ userId: args.wszystkich ? null : user.id, from, to, done: true }), 40, reminderRow),
        link: "/kalendarz.html",
      };
    },
  },
  {
    name: "dodaj_przypomnienie",
    label: "Zapisuję w kalendarzu",
    description:
      "Zapisuje „Pamiętaj”: coś, czego nie da się zapisać przy firmie (np. kupić karty, zadzwonić do drukarni). Telefon do firmy, którą mamy w apce, i Google Meet zapisuj przez zmien_firme. Pojawi się w dzwonku, Kalendarzu i iCloud tej osoby.",
    inputSchema: obj(
      {
        tytul: text("Krótko, co zrobić, np. 'Odebrać wizytówki z drukarni'"),
        kiedy: text("RRRR-MM-DD (cały dzień) albo RRRR-MM-DDTGG:MM czasu polskiego"),
        dla: text("Imię osoby albo 'obaj'. Puste = osoba, która teraz pisze"),
        id_firmy: int("id_firmy z szukaj_firmy, jeśli dotyczy leada"),
        opis: text("Szczegóły, jeśli są"),
        trwa_minut: int("Tylko dla wydarzeń z godziną, które trwają, np. spotkanie 60. Zwykłe przypomnienie: pomiń"),
      },
      ["tytul", "kiedy"]
    ),
    async run(args, user) {
      // telefon do firmy z apki to "Oddzwon" przy tej firmie, a nie osobna karteczka
      if (/dzwo[nń]|telefon|meet/i.test(args.tytul || "")) {
        const numbers = `${args.tytul} ${args.opis || ""}`.match(/\d(?:[\s-]?\d){8,}/g) || [];
        const known = numbers.flatMap((n) => findFirms(n.replace(/\D/g, "").slice(-9)).filter((r) => r.niche_slug).map((r) => r.id));
        const ids = [...new Set([...(args.id_firmy ? [args.id_firmy] : []), ...known])];
        if (ids.length) fail(`Ta firma jest w apce. Zapisz to przez zmien_firme (oddzwonic albo spotkanie, do tego notatka), każdą firmę osobno. id: ${ids.join(", ")}.`);
      }
      const r = reminders.add(
        { title: args.tytul, when_at: args.kiedy, who: whoFor(args.dla, user), lead_id: args.id_firmy || null, note: args.opis || "", duration_min: args.trwa_minut || 0 },
        user
      );
      return { zapisane: true, ...reminderRow(r), icloud: await icloud(calendarSync.flushForReminder(r.id)) };
    },
  },
  {
    name: "zmien_przypomnienie",
    label: "Poprawiam przypomnienie",
    description: "Zmienia, odhacza albo usuwa przypomnienie. id z narzędzi dzisiaj lub kalendarz. Podaj tylko to, co się zmienia.",
    inputSchema: obj(
      {
        id: int("Numer przypomnienia"),
        tytul: text("Nowa treść"),
        kiedy: text("RRRR-MM-DD albo RRRR-MM-DDTGG:MM"),
        dla: text("Imię osoby albo 'obaj'"),
        opis: text("Nowe szczegóły"),
        zrobione: { type: "boolean", description: "true = odhacz, false = przywróć" },
        usun: { type: "boolean", description: "true = usuń całkiem" },
      },
      ["id"]
    ),
    async run(args, user) {
      const id = Number(args.id) || 0;
      if (args.usun) {
        const r = reminders.remove(id);
        await icloud(calendarSync.flushForReminder(id));
        return { usuniete: true, ...reminderRow(r) };
      }
      const body = {};
      if (args.tytul !== undefined) body.title = args.tytul;
      if (args.kiedy !== undefined) body.when_at = args.kiedy;
      if (args.opis !== undefined) body.note = args.opis;
      if (args.dla !== undefined) body.who = whoFor(args.dla, user);
      if (args.zrobione !== undefined) body.done = args.zrobione;
      const r = reminders.update(id, body);
      const where = await icloud(calendarSync.flushForReminder(id));
      return { zapisane: true, ...reminderRow(r), ...(r.done_at ? {} : { icloud: where }) };
    },
  },
  {
    name: "zmien_firme",
    label: "Zapisuję przy firmie",
    description:
      "Zapisuje przy leadzie z Cold Call: termin Google Meet, dzień oddzwonienia, status, kto dzwoni albo notatkę. Podaj tylko to, o co proszono. Pusty tekst przy terminie go czyści. To właściwe miejsce na „przypomnij mi, żeby zadzwonić do…”. Meet i oddzwonienie trafiają też do dzwonka, Kalendarza i iCloud osoby, która dzwoni.",
    inputSchema: obj(
      {
        id: int("id_firmy z szukaj_firmy"),
        spotkanie: text("Termin Google Meet: RRRR-MM-DDTGG:MM. Status sam zmieni się na Google Meet"),
        oddzwonic: text("RRRR-MM-DD albo RRRR-MM-DDTGG:MM"),
        status: { type: "string", enum: INTERESTED_OPTIONS.filter((o) => o.value !== "dopiete").map((o) => o.label), description: "Nowy status" },
        kto: text("Imię osoby, która dzwoni"),
        notatka: text("Notatka do dopisania (stare zostają)"),
      },
      ["id"]
    ),
    async run(args, user) {
      const { updateLead } = require("../routes/leads");
      const lead = db.prepare("SELECT id, company_name, interested, caller, google_term, callback_when FROM leads WHERE id = ?").get(Number(args.id) || 0);
      if (!lead) fail("Nie ma takiej firmy.");
      const body = {};
      const term = (value, needsHour) => {
        const v = String(value).trim();
        if (v && (!reminders.isWhen(v) || (needsHour && v.length === 10))) fail(needsHour ? "Spotkanie musi mieć dzień i godzinę: RRRR-MM-DDTGG:MM." : "Podaj prawdziwą datę: RRRR-MM-DD.");
        if (v && v.slice(0, 10) < localDate()) fail("Ten dzień już minął.");
        return v;
      };
      if (args.spotkanie !== undefined) body.google_term = term(args.spotkanie, true);
      if (args.oddzwonic !== undefined) body.callback_when = term(args.oddzwonic, false);
      if (args.kto !== undefined) body.caller = whoFor(args.kto, user) || fail("Podaj jedną osobę.");
      if (args.status !== undefined) {
        body.interested = INTERESTED_OPTIONS.find((o) => o.label === args.status)?.value || fail("Nie ma takiego statusu.");
        if (body.interested === "dopiete") fail("Dopięcie klienta zapisz w apce, bo od razu zakłada się jego kartę.");
      } else if (body.google_term && !["closing", "dopiete"].includes(lead.interested)) body.interested = "google_meet";
      else if (body.callback_when && ["nieruszone", "brak_wlasciciela"].includes(lead.interested)) body.interested = "oddzwon_my";
      const note = String(args.notatka || "").trim().slice(0, 5000);
      if (!Object.keys(body).length && !note) fail("Napisz, co zmienić.");
      // bez "Kto dzwoni" termin nie mialby wlasciciela w dzwonku i Kalendarzu
      if ((body.google_term || body.callback_when) && !lead.caller && !body.caller) body.caller = user.display_name;
      if (Object.keys(body).length) {
        const { error } = updateLead(lead.id, body, user);
        if (error) fail(error);
      }
      if (body.callback_when) db.prepare("UPDATE leads SET callback_pinned = 1 WHERE id = ?").run(lead.id);
      if (note) db.prepare("INSERT INTO lead_notes (lead_id, content) VALUES (?, ?)").run(lead.id, note);
      const after = db.prepare("SELECT interested, caller, google_term, callback_when FROM leads WHERE id = ?").get(lead.id);
      const show = (l) => ({ status: statusLabel(l.interested), kto: l.caller, spotkanie: l.google_term, oddzwonic: l.callback_when });
      const where = async (field, flush) => {
        if (!(field in body)) return {};
        const result = await icloud(flush(lead.id));
        return { [field === "google_term" ? "icloud_spotkanie" : "icloud_telefon"]: after[field] ? result : "usunięte z kalendarza" };
      };
      return {
        zapisane: true,
        firma: lead.company_name,
        bylo: show(lead),
        jest: show(after),
        ...(note ? { dopisana_notatka: note } : {}),
        ...(await where("google_term", calendarSync.flushForLead)),
        ...(await where("callback_when", calendarSync.flushForCallback)),
        link: `/script.html?leadId=${lead.id}`,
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
    name: "restauracje",
    label: "Sprawdzam restauracje",
    description: "Lokale z systemem rezerwacji: etap, ile kroków zrobione i co jest następne do startu.",
    inputSchema: obj(),
    run() {
      const { RESTAURANT_STATUSES, RESTAURANT_STEPS } = require("../constants");
      return {
        lokale: require("../routes/restaurants").listRestaurants().map((r) => ({
          nazwa: r.name,
          miasto: r.city,
          etap: RESTAURANT_STATUSES.find((s) => s.value === r.status)?.label,
          zrobione: `${r.steps.length}/${RESTAURANT_STEPS.length}`,
          nastepny_krok: r.next,
          notatka: r.note,
        })),
        link: "/restauracje.html",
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
];

// "mcp__mmates__kasa" -> "Zaglądam do Kasy"
function toolLabel(name) {
  return TOOLS.find((t) => t.name === String(name).replace(/^mcp__mmates__/, ""))?.label || "Sprawdzam w apce";
}

module.exports = { TOOLS, toolLabel };
