// "Aplikacje" w appce: Cold Call i Karty NFC (constants.js APPS). Tu mieszka odpowiedz na pytanie
// "skad to przyszlo" - dla klienta, wpisu w Kasie i naleznosci. Nic nie zgadujemy wstecz na sile:
//   klient:  wybrane recznie (clients.source) -> z leada = Cold Call -> "inne"
//   wpis:    wybrane recznie (transactions.app) -> klient, ktorego dotyczy naleznosc/rachunek -> "inne"
const db = require("./db");
const { APPS, APP_OTHER } = require("./constants");

const APP_VALUES = [...APPS.map((a) => a.value), APP_OTHER.value];
const isApp = (v) => APP_VALUES.includes(v);

const clientApp = (c) => (isApp(c.source) ? c.source : c.lead_id ? "coldcall" : APP_OTHER.value);

function appResolver() {
  const clients = db.prepare("SELECT id, lead_id, source FROM clients").all();
  const byClient = new Map(clients.map((c) => [c.id, clientApp(c)]));
  const byLead = new Map(clients.filter((c) => c.lead_id).map((c) => [c.lead_id, clientApp(c)]));
  const leadOfDue = new Map(db.prepare("SELECT id, lead_id FROM client_dues").all().map((d) => [d.id, d.lead_id]));
  const clientOfBill = new Map(
    db.prepare("SELECT b.id, c.client_id FROM bills b JOIN contracts c ON c.id = b.contract_id").all().map((b) => [b.id, b.client_id])
  );
  // dopiety lead bez karty klienta to z definicji cold call
  const ofLead = (leadId) => byLead.get(leadId) || "coldcall";
  const ofTransaction = (t) => {
    if (isApp(t.app)) return t.app;
    const [kind, id] = String(t.source_key || "").split(":");
    if (kind === "due" && leadOfDue.has(Number(id))) return ofLead(leadOfDue.get(Number(id)));
    if (kind === "bill" && clientOfBill.has(Number(id))) return byClient.get(clientOfBill.get(Number(id))) || APP_OTHER.value;
    return APP_OTHER.value;
  };
  return { ofLead, ofTransaction };
}

// { coldcall: { income, expense, balance, pendingDues, clients }, nfc: {...}, inne: {...} } w zlotych
function moneyByApp() {
  const { ofLead, ofTransaction } = appResolver();
  const out = Object.fromEntries(APP_VALUES.map((v) => [v, { income: 0, expense: 0, pendingDues: 0, clients: 0 }]));
  for (const t of db.prepare("SELECT app, source_key, category, amount_grosze FROM transactions").all()) {
    out[ofTransaction(t)][t.category === "przychod" ? "income" : "expense"] += t.amount_grosze;
  }
  for (const d of db.prepare("SELECT lead_id FROM client_dues WHERE status = 'pending'").all()) out[ofLead(d.lead_id)].pendingDues += 1;
  // klienci = dopiete leady (jak w summary()) + karty klientow bez leada
  for (const l of db.prepare("SELECT id FROM leads WHERE interested = 'dopiete'").all()) out[ofLead(l.id)].clients += 1;
  for (const c of db.prepare("SELECT lead_id, source FROM clients WHERE lead_id IS NULL").all()) out[clientApp(c)].clients += 1;
  for (const v of Object.values(out)) {
    v.balance = (v.income - v.expense) / 100;
    v.income /= 100;
    v.expense /= 100;
  }
  return out;
}

module.exports = { APP_VALUES, isApp, clientApp, appResolver, moneyByApp };
