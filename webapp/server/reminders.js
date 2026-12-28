// Przypomnienia i wlasne wpisy w kalendarzu (tabela reminders). Dodaje je czlowiek w Kalendarzu albo
// Claude w czacie. Widac je w dzwonku, Kalendarzu, na Starcie i w iCloud (calendarSync.js).
// when_at = "YYYY-MM-DD" (caly dzien) albo "YYYY-MM-DDTHH:MM"; user_id NULL = dla obu osob;
// duration_min 0 = przypomnienie, wiecej = wydarzenie, ktore tyle trwa.

const db = require("./db");
const { localDate } = require("./time");

const WHEN_FORMAT = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?$/;

const invalid = (message, status = 400) => Object.assign(new Error(message), { status, forClaude: true });

// format to za malo: 2027-02-30 tez musi odpasc
function isWhen(value) {
  if (!WHEN_FORMAT.test(value)) return false;
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const SELECT = `SELECT r.id, r.user_id, r.title, r.note, r.when_at, r.duration_min, r.lead_id, r.done_at, r.created_by,
    COALESCE(u.display_name, '') AS who, l.company_name AS company, l.phone, l.city
  FROM reminders r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN leads l ON l.id = r.lead_id`;

const get = (id) => db.prepare(`${SELECT} WHERE r.id = ?`).get(id);

// userId = tylko jego i wspolne; bez userId = wszystkich. done: czy razem z odhaczonymi
function list({ userId = null, from = "", to = "", done = false } = {}) {
  return db
    .prepare(
      `${SELECT} WHERE (@userId IS NULL OR r.user_id IS NULL OR r.user_id = @userId)
         AND substr(r.when_at, 1, 10) >= @from AND (@to = '' OR substr(r.when_at, 1, 10) <= @to)
         AND (@done OR r.done_at IS NULL)
       ORDER BY r.when_at, r.id`
    )
    .all({ userId, from, to, done: done ? 1 : 0 });
}

// Tylko pola, ktore ktos podal. who: imie osoby albo "" (dla obu).
function values(body, current = null) {
  const out = {};
  if ("title" in body || !current) {
    out.title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
    if (!out.title) throw invalid("Wpisz, o czym przypomnieć");
  }
  if ("note" in body) out.note = String(body.note ?? "").trim().slice(0, 2000);
  if ("when_at" in body || !current) {
    out.when_at = String(body.when_at ?? "");
    if (!isWhen(out.when_at)) throw invalid("Podaj prawdziwą datę: RRRR-MM-DD albo RRRR-MM-DDTGG:MM");
    if (out.when_at.slice(0, 10) < localDate() && out.when_at !== current?.when_at) throw invalid("Ten dzień już minął");
  }
  if ("duration_min" in body) {
    out.duration_min = Number(body.duration_min) || 0;
    if (!Number.isInteger(out.duration_min) || out.duration_min < 0 || out.duration_min > 1440) throw invalid("Nieprawidłowy czas trwania");
  }
  if ("who" in body) {
    const user = body.who ? db.prepare("SELECT id FROM users WHERE display_name = ? AND role = 'user'").get(String(body.who)) : null;
    if (body.who && !user) throw invalid("Nie ma takiej osoby");
    out.user_id = user ? user.id : null;
  }
  if ("lead_id" in body) {
    out.lead_id = body.lead_id ? Number(body.lead_id) : null;
    if (out.lead_id && !db.prepare("SELECT 1 FROM leads WHERE id = ?").get(out.lead_id)) throw invalid("Nie ma takiej firmy");
  }
  if ("done" in body) out.done_at = body.done ? current?.done_at || new Date().toISOString() : null;
  return out;
}

// bez "who" przypomnienie jest dla osoby, ktora je dodaje
function add(body, user) {
  const v = { note: "", duration_min: 0, lead_id: null, user_id: user.id, ...values(body) };
  const info = db
    .prepare(
      `INSERT INTO reminders (user_id, title, note, when_at, duration_min, lead_id, created_by)
       VALUES (@user_id, @title, @note, @when_at, @duration_min, @lead_id, @created_by)`
    )
    .run({ ...v, created_by: user.display_name });
  return get(info.lastInsertRowid);
}

function update(id, body) {
  const current = get(id);
  if (!current) throw invalid("Nie ma takiego przypomnienia", 404);
  const v = values(body, current);
  if (!Object.keys(v).length) throw invalid("Brak zmian");
  db.prepare(`UPDATE reminders SET ${Object.keys(v).map((k) => `${k} = @${k}`).join(", ")} WHERE id = @id`).run({ ...v, id });
  return get(id);
}

function remove(id) {
  const current = get(id);
  if (!current) throw invalid("Nie ma takiego przypomnienia", 404);
  db.prepare("DELETE FROM reminders WHERE id = ?").run(id);
  return current;
}

const link = (r) => (r.lead_id && r.company ? `/script.html?leadId=${r.lead_id}` : `/kalendarz.html?dzien=${r.when_at.slice(0, 10)}`);

module.exports = { isWhen, list, get, add, update, remove, link };
