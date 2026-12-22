// "Do rozliczenia" w Kasie: kazda wplata od klienta raz, na etapie, na ktorym teraz jest:
//   issue - trzeba wystawic rachunek, send - wystawiony, trzeba wyslac, money - czekamy na pieniadze.
// Laczy dwa zrodla, ktore opisuja te same pieniadze: rachunki z umow (billing.js billingTodo) i
// naleznosci dopietych leadow (finance.js client_dues). Naleznosc, ktorej odpowiada rachunek, jest
// przy nim (dues); zostaja same tylko te bez rachunku, np. klient bez umowy.
const db = require("./db");
const { localDate } = require("./time");
const { billingTodo, BILL_PARTS } = require("./billing");
const { pendingDuesList } = require("./finance");
const { clientApp } = require("./apps");

const STEP = { issue: "issue", send: "send", unpaid: "money", overdue: "money" };

function settleList(today = localDate()) {
  const clients = new Map(db.prepare("SELECT id, lead_id, source FROM clients").all().map((c) => [c.id, c]));
  const clientOfLead = new Map([...clients.values()].filter((c) => c.lead_id).map((c) => [c.lead_id, c.id]));
  const pending = pendingDuesList();
  const confirmed = new Set(
    db.prepare("SELECT lead_id, kind, period FROM client_dues WHERE status = 'confirmed'").all().map((d) => `${d.lead_id}:${d.kind}:${d.kind === "monthly" ? d.period : ""}`)
  );
  const taken = new Set();

  const rows = billingTodo(today).map((t) => {
    const client = clients.get(t.client_id);
    const wanted = (BILL_PARTS[t.kind] || [])
      .filter((p) => p !== "wykup" && client.lead_id)
      .map((p) => (p === "wykonanie" ? { kind: "onetime", period: "" } : { kind: "monthly", period: t.period }));
    const dues = wanted.flatMap((w) => pending.filter((d) => !taken.has(d.id) && d.lead_id === client.lead_id && d.kind === w.kind && (w.kind === "onetime" || d.period === w.period)));
    for (const d of dues) taken.add(d.id);
    return {
      step: STEP[t.type],
      app: clientApp(client),
      client: t.client_name,
      client_id: t.client_id,
      detail: t.detail,
      amount: t.amount,
      late: t.late,
      contract_id: t.contract_id,
      kind: t.kind,
      period: t.period || "",
      bill_id: t.bill_id || null,
      due_on: t.due_on || "",
      sent_on: t.sent_on || "",
      dues: dues.map((d) => d.id),
      // pieniadze wpisane do Kasy wczesniej niz rachunek
      moneyIn: wanted.length > 0 && wanted.every((w) => confirmed.has(`${client.lead_id}:${w.kind}:${w.period}`)),
    };
  });

  for (const d of pending) {
    if (taken.has(d.id)) continue;
    rows.push({
      step: "money",
      app: d.app,
      client: d.company,
      client_id: clientOfLead.get(d.lead_id) || null,
      detail: d.kind === "onetime" ? "wykonanie strony" : "abonament",
      amount: d.amount,
      late: d.kind === "monthly" && d.period < today.slice(0, 7),
      kind: d.kind,
      period: d.period,
      bill_id: null,
      dues: [d.id],
      moneyIn: false,
    });
  }
  return rows.sort((a, b) => a.client.localeCompare(b.client, "pl") || (a.period || "").localeCompare(b.period || ""));
}

// ile spraw czeka: { all, coldcall, nfc, inne }
function settleCounts() {
  const out = { all: 0, coldcall: 0, nfc: 0, inne: 0 };
  for (const r of settleList()) {
    out.all += 1;
    out[r.app] += 1;
  }
  return out;
}

module.exports = { settleList, settleCounts };
