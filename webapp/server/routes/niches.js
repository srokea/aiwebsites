const express = require("express");
const multer = require("multer");
const Papa = require("papaparse");
const db = require("../db");
const { mapRowsToLeads } = require("../csvImport");
const { computeCalledAt, computeDopieteAt, STATS_ELIGIBLE_SQL, STATS_BREAKDOWN_SQL } = require("../leadStatus");
const { listScriptFiles } = require("./scripts");
const { stripDiacritics } = require("../text");
const {
  NICHE_COLORS,
  INTERESTED_OPTIONS,
  ANSWERED_OPTIONS,
  WEBSITE_STATUS_OPTIONS,
  QUALITY_OPTIONS,
  PLATFORM_TAGS,
  PLATFORM_META,
  LEAD_COLUMN_KEYS,
} = require("../constants");
const { getCallerNames } = require("../callers");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

function slugify(name) {
  return stripDiacritics(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

// niches.columns: '' w bazie = wszystkie kolumny. Front zawsze dostaje pelna, uporzadkowana liste.
function parseColumns(raw) {
  if (!raw) return LEAD_COLUMN_KEYS.slice();
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return LEAD_COLUMN_KEYS.slice();
    const want = new Set(arr.map(String));
    const picked = LEAD_COLUMN_KEYS.filter((k) => want.has(k));
    return picked.length ? picked : LEAD_COLUMN_KEYS.slice();
  } catch {
    return LEAD_COLUMN_KEYS.slice();
  }
}
// Zapis: pelny zestaw (albo pusty/nieznany input) -> '' (== "wszystkie"); inaczej JSON w kolejnosci kanonicznej.
// input moze byc tablica (JSON body) albo JSON-string (pole formularza przy imporcie CSV).
function serializeColumns(input) {
  let arr = input;
  if (typeof arr === "string") {
    try {
      arr = JSON.parse(arr);
    } catch {
      arr = [];
    }
  }
  if (!Array.isArray(arr)) return "";
  const want = new Set(arr.map(String));
  const picked = LEAD_COLUMN_KEYS.filter((k) => want.has(k));
  if (!picked.length || picked.length === LEAD_COLUMN_KEYS.length) return "";
  return JSON.stringify(picked);
}

const ENUM_VALUES = {
  answered: new Set(ANSWERED_OPTIONS.map((o) => o.value)),
  interested: new Set(INTERESTED_OPTIONS.map((o) => o.value)),
  has_social: new Set(WEBSITE_STATUS_OPTIONS.map((o) => o.value)),
  quality: new Set(QUALITY_OPTIONS.map((o) => o.value)),
};

// "called"/"eligible" pomijaja leady ze Strona = "Tak" (patrz STATS_ELIGIBLE_SQL) -
// "total" to pelna liczba leadow w niszy.
function nicheStats(nicheId) {
  return db
    .prepare(
      `SELECT COUNT(*) total,
              COALESCE(SUM(${STATS_ELIGIBLE_SQL}), 0) eligible,
              COALESCE(SUM(called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}), 0) called
       FROM leads WHERE niche_id = ?`
    )
    .get(nicheId);
}

// GET /api/niches - lista nisz + statystyki do kafelkow
router.get("/", (req, res) => {
  const niches = db.prepare("SELECT * FROM niches ORDER BY created_at ASC").all();

  // jedno zapytanie zbiorcze zamiast dwoch na kazda nisze
  const statsRows = db
    .prepare(
      `SELECT niche_id, COUNT(*) total,
              COALESCE(SUM(${STATS_ELIGIBLE_SQL}), 0) eligible,
              COALESCE(SUM(called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}), 0) called,
              COALESCE(SUM(interested = 'dopiete'), 0) won,
              COALESCE(SUM(interested IN ('oddzwon_my', 'my_dzwonimy', 'oczekiwanie')), 0) waiting,
              COALESCE(SUM(google_term >= strftime('%Y-%m-%dT%H:%M', 'now', 'localtime')), 0) meets
       FROM leads GROUP BY niche_id`
    )
    .all();
  const statsByNiche = new Map(statsRows.map((r) => [r.niche_id, r]));

  res.json(
    niches.map((n) => {
      const s = statsByNiche.get(n.id);
      return {
        ...n,
        columns: parseColumns(n.columns),
        total: s?.total || 0,
        eligible: s?.eligible || 0,
        called: s?.called || 0,
        won: s?.won || 0,
        waiting: s?.waiting || 0,
        meets: s?.meets || 0,
      };
    })
  );
});

// POST /api/niches - recznie zalozona PUSTA nisza (bez pliku). `columns` opcjonalne (tablica
// kluczy z LEAD_COLUMN_KEYS); brak / pelny zestaw => wszystkie kolumny.
router.post("/", (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "Podaj nazwe niszy" });

  const columns = serializeColumns(req.body.columns);

  const baseSlug = slugify(name) || "nisza";
  let slug = baseSlug;
  let i = 2;
  while (db.prepare("SELECT id FROM niches WHERE slug = ?").get(slug)) {
    slug = `${baseSlug}-${i++}`;
  }

  const id = db.prepare("INSERT INTO niches (name, slug, columns) VALUES (?, ?, ?)").run(name, slug, columns).lastInsertRowid;
  const niche = db.prepare("SELECT * FROM niches WHERE id = ?").get(id);
  res.status(201).json({ ...niche, columns: parseColumns(niche.columns), ...nicheStats(id) });
});

// ---------- widok "status ze wszystkich nisz" (#5 - klik w status na dashboardzie) ----------
// niche.html?status=dopiete - ta sama tabela co w niszy, ale leady z KAZDEJ niszy z danym
// statusem. Warunek jest dokladnie ten sam co w legendzie "Status zainteresowania" (patrz
// routes/stats.js), zeby liczba na dashboardzie = liczba wierszy tutaj. Google Meet liczy
// sie po nadchodzacych terminach (google_term w przyszlosci), reszta po polu "Zainteresowany".
function statusFilter(value) {
  if (value === "google_meet") {
    return { sql: "leads.google_term <> '' AND leads.google_term >= strftime('%Y-%m-%dT%H:%M', 'now', 'localtime')", args: [] };
  }
  return { sql: `leads.interested = ? AND ${STATS_BREAKDOWN_SQL}`, args: [value] };
}

router.get("/_status/:value", (req, res) => {
  const opt = INTERESTED_OPTIONS.find((o) => o.value === req.params.value);
  if (!opt) return res.status(404).json({ error: "Nieznany status" });
  const f = statusFilter(opt.value);

  const t = db
    .prepare(
      `SELECT COUNT(*) total,
              COALESCE(SUM(${STATS_ELIGIBLE_SQL}), 0) eligible,
              COALESCE(SUM(called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}), 0) called
       FROM leads WHERE ${f.sql}`
    )
    .get(...f.args);
  const byCaller = db
    .prepare(
      `SELECT caller, COUNT(*) c FROM leads
       WHERE ${f.sql} AND called_at IS NOT NULL AND caller <> '' AND ${STATS_ELIGIBLE_SQL}
       GROUP BY caller`
    )
    .all(...f.args);
  const myCalledToday = db
    .prepare(
      `SELECT COUNT(*) c FROM leads
       WHERE caller = ? AND called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}
         AND date(called_at, 'localtime') = date('now', 'localtime')`
    )
    .get(req.user.display_name).c;

  res.json({
    id: 0,
    status: opt.value,
    name: `${opt.label} — wszystkie nisze`,
    color: opt.color,
    columns: [...LEAD_COLUMN_KEYS],
    myCalledToday,
    total: t.total,
    eligible: t.eligible,
    called: t.called,
    todo: t.eligible - t.called,
    byCaller,
  });
});

router.get("/_status/:value/leads", (req, res) => {
  const opt = INTERESTED_OPTIONS.find((o) => o.value === req.params.value);
  if (!opt) return res.status(404).json({ error: "Nieznany status" });
  const f = statusFilter(opt.value);

  const leads = db
    .prepare(
      `SELECT leads.*, niches.name AS niche_name, niches.slug AS niche_slug, niches.color AS niche_color,
              (SELECT COUNT(*) FROM lead_call_attempts WHERE lead_call_attempts.lead_id = leads.id) AS attempts_count
       FROM leads JOIN niches ON niches.id = leads.niche_id
       WHERE ${f.sql} ORDER BY niches.name COLLATE NOCASE, leads.id ASC`
    )
    .all(...f.args);
  const ids = leads.map((l) => l.id);
  const notesByLead = new Map();
  if (ids.length) {
    const noteRows = db
      .prepare(
        `SELECT id, lead_id, content, created_at FROM lead_notes
         WHERE lead_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at DESC, id DESC`
      )
      .all(...ids);
    for (const { lead_id, ...note } of noteRows) {
      if (!notesByLead.has(lead_id)) notesByLead.set(lead_id, []);
      notesByLead.get(lead_id).push(note);
    }
  }
  res.json(leads.map((l) => ({ ...l, notes_list: notesByLead.get(l.id) || [] })));
});

// GET /api/niches/:slug - szczegoly niszy + statystyki per osoba + dzienny licznik
router.get("/:slug", (req, res) => {
  const niche = db.prepare("SELECT * FROM niches WHERE slug = ?").get(req.params.slug);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });

  const { total, eligible, called } = nicheStats(niche.id);
  const byCaller = db
    .prepare(
      `SELECT caller, COUNT(*) c FROM leads
       WHERE niche_id = ? AND called_at IS NOT NULL AND caller <> '' AND ${STATS_ELIGIBLE_SQL}
       GROUP BY caller`
    )
    .all(niche.id);
  // called_at trzymamy w UTC (ISO), wiec obie strony porownania musza byc w czasie lokalnym,
  // inaczej licznik "dzisiaj" resetuje sie o 01:00/02:00 zamiast o polnocy.
  const calledToday = db
    .prepare(
      `SELECT COUNT(*) c FROM leads
       WHERE niche_id = ? AND called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}
         AND date(called_at, 'localtime') = date('now', 'localtime')`
    )
    .get(niche.id).c;

  // #1 - licznik "x/10 dzisiaj" w niszy jest UNIWERSALNY: telefony zalogowanego usera z DZIS
  // ze WSZYSTKICH nisz (nie resetuje sie przy przejsciu do innej niszy). Liczone po leads.caller
  // = po tym, kto jest wpisany jako dzwoniacy (ta sama zasada co /api/stats/caller/:name).
  const myCalledToday = db
    .prepare(
      `SELECT COUNT(*) c FROM leads
       WHERE caller = ? AND called_at IS NOT NULL AND ${STATS_ELIGIBLE_SQL}
         AND date(called_at, 'localtime') = date('now', 'localtime')`
    )
    .get(req.user.display_name).c;

  res.json({
    ...niche,
    columns: parseColumns(niche.columns),
    myCalledToday,
    total,
    eligible,
    called,
    todo: eligible - called,
    byCaller,
    calledToday,
  });
});

// GET /api/niches/:slug/leads - leady danej niszy, kazdy z lista notatek (najnowsza pierwsza)
router.get("/:slug/leads", (req, res) => {
  const niche = db.prepare("SELECT id FROM niches WHERE slug = ?").get(req.params.slug);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });

  const leads = db
    .prepare(
      `SELECT leads.*,
              (SELECT COUNT(*) FROM lead_call_attempts WHERE lead_call_attempts.lead_id = leads.id) AS attempts_count
       FROM leads WHERE niche_id = ? ORDER BY id ASC`
    )
    .all(niche.id);
  const noteRows = db
    .prepare(
      `SELECT lead_notes.id, lead_notes.lead_id, lead_notes.content, lead_notes.created_at
       FROM lead_notes JOIN leads ON leads.id = lead_notes.lead_id
       WHERE leads.niche_id = ? ORDER BY lead_notes.created_at DESC, lead_notes.id DESC`
    )
    .all(niche.id);
  const notesByLead = new Map();
  for (const { lead_id, ...note } of noteRows) {
    if (!notesByLead.has(lead_id)) notesByLead.set(lead_id, []);
    notesByLead.get(lead_id).push(note);
  }

  res.json(leads.map((l) => ({ ...l, notes_list: notesByLead.get(l.id) || [] })));
});

// POST /api/niches/:slug/leads - recznie dodany lead (#15). Wymagana jest tylko nazwa firmy;
// reszta pol startuje z tymi samymi wartosciami domyslnymi co przy imporcie CSV (m.in.
// interested = "nieruszone"), zeby recznie dodany lead nie rozni sie niczym od wgranego z pliku.
router.post("/:slug/leads", (req, res) => {
  const niche = db.prepare("SELECT id FROM niches WHERE slug = ?").get(req.params.slug);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });

  const companyName = String(req.body.company_name || "").trim();
  if (!companyName) return res.status(400).json({ error: "Podaj nazwe firmy" });

  // Startujemy z tymi samymi domyslnymi wartosciami co import CSV; nadpisujemy tylko te pola,
  // ktore przyszly w body i przechodza walidacje (enumy z constants.js).
  const lead = {
    niche_id: niche.id,
    company_name: companyName,
    city: String(req.body.city || "").trim(),
    phone: String(req.body.phone || "").replace(/[^\d+]/g, ""),
    website_url: String(req.body.website_url || "").trim(),
    quality: "",
    has_social: "",
    answered: "",
    interested: "nieruszone",
    caller: "",
    reminder: String(req.body.reminder || "").trim(),
    callback_when: String(req.body.callback_when || "").trim(),
    google_term: String(req.body.google_term || "").trim(),
    open_time: String(req.body.open_time || "").trim(),
    close_time: String(req.body.close_time || "").trim(),
    research_notes: String(req.body.research_notes || "").trim(),
  };

  for (const field of ["quality", "has_social", "answered", "interested"]) {
    if (req.body[field] === undefined) continue;
    const value = String(req.body[field]);
    if (value === "" || ENUM_VALUES[field].has(value)) lead[field] = value;
    else return res.status(400).json({ error: `Nieprawidlowa wartosc "${value}" dla pola ${field}` });
  }
  if (req.body.caller !== undefined) {
    const caller = String(req.body.caller);
    if (caller && !getCallerNames().includes(caller)) return res.status(400).json({ error: `Nieznany dzwoniacy: "${caller}"` });
    lead.caller = caller;
  }
  for (const tag of PLATFORM_TAGS) lead[`tag_${tag}`] = req.body[`tag_${tag}`] ? 1 : 0;
  // jak w PATCH /api/leads/:id - kto ustawil termin (kalendarz iCloud, patrz calendarSync.js)
  lead.google_term_by = lead.google_term ? req.user?.display_name || "" : "";

  const cols = Object.keys(lead);
  const info = db
    .prepare(`INSERT INTO leads (${cols.join(", ")}, called_at, dopiete_at) VALUES (${cols.map((c) => `@${c}`).join(", ")}, @called_at, @dopiete_at)`)
    .run({ ...lead, called_at: computeCalledAt(lead), dopiete_at: computeDopieteAt(lead) });

  const saved = db.prepare("SELECT * FROM leads WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json({ ...saved, notes_list: [] });
});

// GET /api/niches/:slug/export.csv - zrzut AKTUALNEGO stanu tabeli (po wszystkich edycjach),
// nie oryginalnego importu. Naglowki celowo pokrywaja sie z aliasami z csvImport.js, zeby taki
// plik dal sie z powrotem zaimportowac bez recznego mapowania kolumn.
router.get("/:slug/export.csv", (req, res) => {
  const niche = db.prepare("SELECT * FROM niches WHERE slug = ?").get(req.params.slug);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });

  const leads = db.prepare("SELECT * FROM leads WHERE niche_id = ? ORDER BY id ASC").all(niche.id);
  const noteRows = db
    .prepare(
      `SELECT lead_notes.* FROM lead_notes
       JOIN leads ON leads.id = lead_notes.lead_id
       WHERE leads.niche_id = ? ORDER BY lead_notes.created_at ASC, lead_notes.id ASC`
    )
    .all(niche.id);
  const notesByLead = new Map();
  for (const n of noteRows) {
    if (!notesByLead.has(n.lead_id)) notesByLead.set(n.lead_id, []);
    notesByLead.get(n.lead_id).push(`[${n.created_at.slice(0, 10)}] ${n.content}`);
  }

  const interestedLabel = (value) => INTERESTED_OPTIONS.find((o) => o.value === value)?.label || value;

  const rows = leads.map((l) => {
    const row = {
      "Firma": l.company_name,
      "Czy mają własną stronę?": l.has_social,
      "Miasto": l.city,
      "Telefon": l.phone,
      "Jakość": l.quality,
    };
    for (const tag of PLATFORM_TAGS) row[PLATFORM_META[tag].name] = l[`tag_${tag}`] ? "Tak" : "";
    row["Godzina otwarcia"] = l.open_time;
    row["Godzina zamknięcia"] = l.close_time;
    row["Odebrał?"] = l.answered;
    row["Zainteresowany?"] = interestedLabel(l.interested);
    row["Kto dzwonił"] = l.caller;
    row["Kiedy oddzwonić"] = l.callback_when;
    row["Termin Google Meet"] = l.google_term;
    row["Płeć"] = ["k", "m"].includes(l.gender) ? l.gender : "";
    row["Sprawdzone"] = l.social_verified ? "ręcznie" : l.social_check;
    row["Notatki"] = (notesByLead.get(l.id) || []).join(" | ");
    row["Notatki scrapera"] = l.research_notes;
    row["Strona WWW"] = l.website_url;
    return row;
  });

  const csv = Papa.unparse(rows);
  const today = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${niche.slug}-${today}.csv"`);
  // BOM na poczatku - bez tego Excel otwiera polskie znaki jako krzaki
  res.send("\uFEFF" + csv);
});

const insertImported = db.prepare(`
  INSERT INTO leads (
    niche_id, company_name, city, phone, quality, has_social, website_url,
    tag_instagram, tag_facebook, tag_booksy, tag_youtube, tag_tiktok,
    answered, interested, caller, reminder, callback_when, google_term, notes, research_notes, called_at,
    open_time, close_time, social_check, social_verified, gender
  ) VALUES (
    @niche_id, @company_name, @city, @phone, @quality, @has_social, @website_url,
    @tag_instagram, @tag_facebook, @tag_booksy, @tag_youtube, @tag_tiktok,
    @answered, @interested, @caller, @reminder, @callback_when, @google_term, @notes, @research_notes, @called_at,
    @open_time, @close_time, @social_check, @social_verified, @gender
  )
`);
const insertImportNote = db.prepare("INSERT INTO lead_notes (lead_id, content) VALUES (?, ?)");

function insertLeads(nicheId, leads) {
  for (const lead of leads) {
    // ta sama regula "zadzwoniony" co przy recznej edycji leada
    const leadId = insertImported.run({ ...lead, niche_id: nicheId, called_at: computeCalledAt(lead) }).lastInsertRowid;
    // anomalie importu (nierozpoznane wartosci itp.) laduja jako pierwsza notatka leada,
    // bo kolumna leads.notes jest martwa po przejsciu na lead_notes
    if (lead.notes) insertImportNote.run(leadId, lead.notes);
  }
}

// plik z formularza -> leady; przy bledzie { error }
function leadsFromFile(file) {
  if (!file) return { error: "Brak pliku CSV" };
  const parsed = Papa.parse(file.buffer.toString("utf8"), { header: true, skipEmptyLines: true });
  if (parsed.errors.length && !parsed.data.length) return { error: "Nie udalo sie odczytac pliku CSV" };
  const leads = mapRowsToLeads(parsed.data, getCallerNames());
  return leads.length ? { leads } : { error: "Plik CSV nie zawiera zadnych wierszy z danymi" };
}

// POST /api/niches/:slug/import - doklada leady z pliku do istniejacej niszy. Firma, ktora juz jest
// w aplikacji (ten sam numer w dowolnej niszy albo ta sama nazwa i miasto), jest pomijana i nic
// w niej nie zmieniamy: ktos mogl juz do niej dzwonic.
router.post("/:slug/import", upload.single("file"), (req, res) => {
  const niche = db.prepare("SELECT id FROM niches WHERE slug = ?").get(req.params.slug);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });
  const { leads, error } = leadsFromFile(req.file);
  if (error) return res.status(400).json({ error });

  const keys = (l) => {
    const digits = String(l.phone || "").replace(/\D/g, "");
    const name = stripDiacritics(`${l.company_name}|${l.city}`).toLowerCase().replace(/[^a-z0-9|]/g, "");
    return [digits.length >= 9 && digits.slice(-9), l.city && name].filter(Boolean);
  };
  const seen = new Set(db.prepare("SELECT company_name, city, phone FROM leads").all().flatMap(keys));
  const fresh = leads.filter((l) => {
    const k = keys(l);
    if (k.some((x) => seen.has(x))) return false;
    k.forEach((x) => seen.add(x));
    return true;
  });
  db.transaction(() => insertLeads(niche.id, fresh))();
  res.status(201).json({ added: fresh.length, skipped: leads.length - fresh.length });
});

// POST /api/niches/import - tworzy nowa nisze z pliku CSV
router.post("/import", upload.single("file"), (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Podaj nazwe niszy" });
  const { leads, error } = leadsFromFile(req.file);
  if (error) return res.status(400).json({ error });

  const baseSlug = slugify(name) || "nisza";
  let slug = baseSlug;
  let i = 2;
  while (db.prepare("SELECT id FROM niches WHERE slug = ?").get(slug)) {
    slug = `${baseSlug}-${i++}`;
  }

  const insertNiche = db.prepare("INSERT INTO niches (name, slug, columns) VALUES (?, ?, ?)");
  const importColumns = serializeColumns(req.body.columns);
  const nicheId = db.transaction(() => {
    const id = insertNiche.run(name.trim(), slug, importColumns).lastInsertRowid;
    insertLeads(id, leads);
    return id;
  })();

  const niche = db.prepare("SELECT * FROM niches WHERE id = ?").get(nicheId);
  res.status(201).json({ ...niche, columns: parseColumns(niche.columns), ...nicheStats(nicheId), imported: leads.length });
});

// PATCH /api/niches/:id - zmiana nazwy i/lub koloru niszy (ustawienia)
router.patch("/:id", (req, res) => {
  const niche = db.prepare("SELECT * FROM niches WHERE id = ?").get(req.params.id);
  if (!niche) return res.status(404).json({ error: "Nie znaleziono niszy" });

  const updates = {};
  if ("name" in req.body) {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ error: "Nazwa nie moze byc pusta" });
    updates.name = name;
  }
  if ("color" in req.body) {
    const color = String(req.body.color || "");
    if (color && !NICHE_COLORS.includes(color)) return res.status(400).json({ error: `Nieprawidlowy kolor: ${color}` });
    updates.color = color;
  }
  if ("script_file" in req.body) {
    const scriptFile = String(req.body.script_file || "");
    if (!listScriptFiles().includes(scriptFile)) {
      return res.status(400).json({ error: `Nie ma takiego pliku schematu: ${scriptFile}` });
    }
    updates.script_file = scriptFile;
  }
  if ("columns" in req.body) updates.columns = serializeColumns(req.body.columns);
  if (!Object.keys(updates).length) return res.status(400).json({ error: "Brak pol do aktualizacji" });

  const setClauses = Object.keys(updates)
    .map((f) => `${f} = @${f}`)
    .join(", ");
  db.prepare(`UPDATE niches SET ${setClauses} WHERE id = @id`).run({ ...updates, id: req.params.id });

  const updated = db.prepare("SELECT * FROM niches WHERE id = ?").get(req.params.id);
  res.json({ ...updated, columns: parseColumns(updated.columns), ...nicheStats(updated.id) });
});

// DELETE /api/niches/:id - usuniecie niszy wraz z leadami (ON DELETE CASCADE)
router.delete("/:id", (req, res) => {
  const info = db.prepare("DELETE FROM niches WHERE id = ?").run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: "Nie znaleziono niszy" });
  res.json({ ok: true });
});

module.exports = router;
