// "Co czeka dzisiaj" - wspolne dla narzedzia `dzisiaj` i podpowiedzi nad czatem (bez Claude'a).

const db = require("../db");
const { localDate } = require("../time");
const { billingTodo } = require("../billing");

// statusy, przy ktorych stary termin nie jest juz do zrobienia
const CLOSED = "('nie', 'strona', 'zamkniete', 'dopiete')";
const DATE = /^\d{4}-\d{2}-\d{2}/;

// name = null -> wszyscy
function todayData(name, today = localDate()) {
  const mine = name === null ? "" : "AND (l.caller = @name OR (l.caller = '' AND l.google_term_by = @name))";
  const mineCalls = name === null ? "" : "AND l.caller = @name";
  const select = (field) => `SELECT l.id, l.company_name AS firma, l.city AS miasto, l.phone AS telefon, l.caller AS kto,
      l.${field} AS termin, n.name AS nisza, n.slug
    FROM leads l JOIN niches n ON n.id = l.niche_id`;
  const calls = db
    .prepare(
      `${select("callback_when")} WHERE l.callback_when <> '' AND substr(l.callback_when, 1, 10) <= @today
         AND l.interested NOT IN ${CLOSED} ${mineCalls} ORDER BY l.callback_when`
    )
    .all({ today, name })
    .filter((r) => DATE.test(r.termin));
  const meets = db
    .prepare(
      `${select("google_term")} WHERE l.google_term <> ''
         AND (substr(l.google_term, 1, 10) = @today
              OR (substr(l.google_term, 1, 10) < @today AND l.interested = 'google_meet')) ${mine}
       ORDER BY l.google_term`
    )
    .all({ today, name })
    .filter((r) => DATE.test(r.termin));
  const isToday = (r) => r.termin.slice(0, 10) === today;
  return {
    today,
    overdueCalls: calls.filter((r) => !isToday(r)),
    todayCalls: calls.filter(isToday),
    overdueMeets: meets.filter((r) => !isToday(r)),
    todayMeets: meets.filter(isToday),
    // rachunki sa wspolne dla obu osob
    bills: billingTodo(today),
  };
}

// 1 telefon, 2 telefony, 5 telefonow
function plural(n, one, few, many) {
  if (n === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
}

function hint(name) {
  const d = todayData(name);
  const parts = [];
  const add = (n, one, few, many) => n && parts.push(`${n} ${plural(n, one, few, many)}`);
  add(d.overdueCalls.length, "zaległy telefon", "zaległe telefony", "zaległych telefonów");
  add(d.todayCalls.length, "telefon na dziś", "telefony na dziś", "telefonów na dziś");
  add(d.todayMeets.length, "spotkanie dzisiaj", "spotkania dzisiaj", "spotkań dzisiaj");
  // "sprawdz, czy oplacony" przed terminem to samo czekanie - nie liczymy
  add(d.bills.filter((b) => b.type !== "unpaid").length, "rachunek do ogarnięcia", "rachunki do ogarnięcia", "rachunków do ogarnięcia");
  if (!parts.length) return null;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} i ${parts[parts.length - 1]}` : parts[0];
  return { text: `Masz ${list}.`, prompt: "Co mam teraz zrobić?" };
}

module.exports = { todayData, hint, CLOSED };
