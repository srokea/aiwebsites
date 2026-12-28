// "Co czeka dzisiaj" - wspolne dla narzedzia `dzisiaj` i podpowiedzi nad czatem (bez Claude'a).

const db = require("../db");
const { localDate, localDateTime } = require("../time");
const { billingTodo, endingContracts } = require("../billing");
const reminders = require("../reminders");

// statusy, przy ktorych stary termin nie jest juz do zrobienia
const CLOSED = "('nie', 'strona', 'zamkniete', 'dopiete')";
const DATE = /^\d{4}-\d{2}-\d{2}/;

// name = null -> wszyscy
function todayData(name, today = localDate()) {
  const mine = name === null ? "" : "AND (l.caller = @name OR (l.caller = '' AND l.google_term_by = @name))";
  const mineCalls = name === null ? "" : "AND l.caller = @name";
  const select = (field) => `SELECT l.id, l.company_name AS firma, l.city AS miasto, l.phone AS telefon, l.caller AS kto,
      l.${field} AS termin, l.interested AS status, n.name AS nisza, n.slug
    FROM leads l JOIN niches n ON n.id = l.niche_id`;
  const calls = db
    .prepare(
      `${select("callback_when")} WHERE l.callback_when <> '' AND substr(l.callback_when, 1, 10) <= @today
         AND (l.callback_pinned OR l.interested NOT IN ${CLOSED}) ${mineCalls} ORDER BY l.callback_when`
    )
    .all({ today, name })
    .filter((r) => DATE.test(r.termin));
  const meets = db
    .prepare(
      `${select("google_term")} WHERE l.google_term <> ''
         AND (substr(l.google_term, 1, 10) = @today
              OR substr(l.google_term, 1, 10) = date(@today, '+1 day')
              OR (substr(l.google_term, 1, 10) < @today AND l.interested = 'google_meet')) ${mine}
       ORDER BY l.google_term`
    )
    .all({ today, name })
    .filter((r) => DATE.test(r.termin));
  const person = name === null ? null : db.prepare("SELECT id FROM users WHERE display_name = ?").get(name);
  const notes = reminders.list({ userId: person ? person.id : null, to: today });
  const isToday = (r) => r.termin.slice(0, 10) === today;
  return {
    today,
    overdueCalls: calls.filter((r) => !isToday(r)),
    todayCalls: calls.filter(isToday),
    overdueMeets: meets.filter((r) => r.termin.slice(0, 10) < today),
    todayMeets: meets.filter(isToday),
    tomorrowMeets: meets.filter((r) => r.termin.slice(0, 10) > today),
    todayReminders: notes.filter((r) => r.when_at.slice(0, 10) === today),
    overdueReminders: notes.filter((r) => r.when_at.slice(0, 10) < today),
    // rachunki sa wspolne dla obu osob
    bills: billingTodo(today),
  };
}

// 1 telefon, 2 telefony, 5 telefonow
function plural(n, one, few, many) {
  if (n === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
}

const clock = (r) => (r.termin.length > 10 ? ` o ${r.termin.slice(11, 16)}` : "");

// Reszta spraw jednym zdaniem: "3 zaległe telefony i 1 rachunek do ogarnięcia"
function restOfDay(d) {
  const parts = [];
  const add = (n, one, few, many) => n && parts.push(`${n} ${plural(n, one, few, many)}`);
  add(d.overdueCalls.length, "zaległy telefon", "zaległe telefony", "zaległych telefonów");
  add(d.todayCalls.length, "telefon na dziś", "telefony na dziś", "telefonów na dziś");
  add(d.overdueReminders.length, "zaległe przypomnienie", "zaległe przypomnienia", "zaległych przypomnień");
  add(d.todayReminders.length, "przypomnienie na dziś", "przypomnienia na dziś", "przypomnień na dziś");
  // "sprawdz, czy oplacony" przed terminem to samo czekanie - nie liczymy
  add(d.bills.filter((b) => b.type !== "unpaid").length, "rachunek do ogarnięcia", "rachunki do ogarnięcia", "rachunków do ogarnięcia");
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} i ${parts[parts.length - 1]}` : parts[0] || "";
}

// Czym Claude zagaduje na wejsciu: jedna najwazniejsza rzecz dnia, bez pytania modelu (nic nie kosztuje).
// now = "YYYY-MM-DDTHH:mm" czasu polskiego. cta = napis na przycisku, prompt = o co pyta klikniecie.
function hint(name, now = localDateTime()) {
  const d = todayData(name, now.slice(0, 10));
  const rest = restOfDay(d);
  const also = rest ? ` Poza tym: ${rest}.` : "";
  const ahead = d.todayMeets.find((m) => m.termin.length <= 10 || m.termin >= now);
  if (ahead) {
    const more = d.todayMeets.filter((m) => m !== ahead && m.termin >= now).length;
    return {
      text: `${name}, dziś ważny dzień! Meet z firmą ${ahead.firma}${clock(ahead)}${more ? `, a potem jeszcze ${more}` : ""}. Trzeba to domknąć.${also}`,
      cta: "Przygotuj mnie",
      prompt: `Mam dziś Meet z firmą ${ahead.firma}${clock(ahead)}. Przygotuj mnie: co o nich wiemy, na co uważać i jak to domknąć?`,
    };
  }
  const past = [...d.todayMeets, ...d.overdueMeets].reverse().find((m) => m.status === "google_meet");
  if (past) {
    return {
      text: `I jak poszło z firmą ${past.firma}? Zapisz wynik, póki pamiętasz.${also}`,
      cta: "Co dalej?",
      prompt: `Jestem po spotkaniu z firmą ${past.firma}. Co teraz powinienem zapisać i jaki jest następny krok, żeby to domknąć?`,
    };
  }
  const contract = endingContracts(d.today).find((c) => c.days <= 14);
  if (contract) {
    return {
      text: `Umowa z firmą ${contract.name} ${contract.label}. Zadzwoń, zanim temat ucieknie.${also}`,
      cta: "Jak to ugryźć?",
      prompt: `Umowa z firmą ${contract.name} ${contract.label}. Jak zagadać o przedłużenie?`,
    };
  }
  const next = d.tomorrowMeets[0];
  if (next) {
    return {
      text: `Jutro Meet z firmą ${next.firma}${clock(next)}. Dziś wyślij SMS z potwierdzeniem.${also}`,
      cta: "Przygotuj mnie",
      prompt: `Jutro mam Meet z firmą ${next.firma}${clock(next)}. Co o nich wiemy i co przygotować dzisiaj?`,
    };
  }
  if (!rest) return null;
  return { text: `${name}, na dziś: ${rest}.`, cta: "Od czego zacząć?", prompt: "Co mam teraz zrobić?" };
}

// To samo dla modelu: kilka linijek w instrukcji, zeby wiedzial, jaki to dzien, zanim cokolwiek sprawdzi
function dayBrief(name) {
  const d = todayData(name);
  const list = (rows) => rows.slice(0, 5).map((m) => `${m.firma}${clock(m)}`).join(", ");
  return [
    d.todayMeets.length && `Spotkania dziś: ${list(d.todayMeets)}`,
    d.tomorrowMeets.length && `Spotkania jutro: ${list(d.tomorrowMeets)}`,
    d.todayReminders.length && `Przypomnienia na dziś: ${d.todayReminders.slice(0, 5).map((r) => r.title).join(", ")}`,
    d.overdueMeets.length && `Spotkania bez zapisanego wyniku: ${list(d.overdueMeets)}`,
    ...endingContracts().slice(0, 5).map((c) => `Umowa z firmą ${c.name} ${c.label}`),
    restOfDay(d) && `Do zrobienia: ${restOfDay(d)}`,
  ].filter(Boolean).join("\n");
}

module.exports = { todayData, hint, dayBrief, CLOSED };
