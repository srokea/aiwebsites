// #6 - jedna sekcja finansowa. Zrodlo prawdy dla realnych liczb (Bilans / Przychod / Koszty)
// to tabela `transactions`. Zasilaja ja:
//   - reczne wpisy (source_key NULL)                       -> dodawane przez uzytkownika
//   - auto-koszty subskrypcji (EXPENSES w constants.js)    -> bez potwierdzania, source_key 'sub:...'
//   - potwierdzone naleznosci klientow (client_dues)       -> po kliknieciu "Potwierdz", source_key 'due:<id>'
//
// financeSync() jest idempotentne (INSERT OR IGNORE + UNIQUE) - wolamy je przy kazdym
// odczycie kasy/statystyk, zeby panel byl swiezy bez cronjoba.

const db = require("./db");
const { PRICING, EXPENSES } = require("./constants");
const { localDate } = require("./time");
const { getCallers } = require("./callers");
const { appResolver } = require("./apps");

const pad = (n) => String(n).padStart(2, "0");
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const addMonths = (d, k) => {
  const x = new Date(d);
  x.setMonth(x.getMonth() + k);
  return x;
};

// Ile PELNYCH miesiecy minelo od danej daty do teraz (np. dopiecie 13.07 -> pelny miesiac
// dopiero 13.08). Wspolne dla naleznosci klientow i kosztow subskrypcji.
function fullMonthsElapsed(fromIso, now = new Date()) {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return 0;
  let months = (now.getFullYear() - from.getFullYear()) * 12 + (now.getMonth() - from.getMonth());
  if (now.getDate() < from.getDate()) months -= 1;
  return Math.max(0, months);
}

// Auto-posty kosztow subskrypcji - pierwsza oplata w dniu "from", potem co pelny miesiac.
function syncSubscriptions() {
  const now = new Date();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO transactions (occurred_on, description, amount_grosze, category, source_key, created_by)
     VALUES (@occurred_on, @description, @amount_grosze, 'wydatek', @source_key, 'auto')`
  );
  // Zmiana ceny subskrypcji w EXPENSES (np. Claude Code 75 -> 99,96) musi poprawic ROWNIEZ
  // juz zaksiegowane miesiace - INSERT OR IGNORE ich nie ruszy (klucz source_key juz jest),
  // wiec dociagamy kwote/opis wszystkich auto-wpisow danej subskrypcji do aktualnej stawki.
  const reprice = db.prepare(
    `UPDATE transactions SET amount_grosze = @amount_grosze, description = @description
     WHERE created_by = 'auto' AND source_key LIKE @like
       AND (amount_grosze <> @amount_grosze OR description <> @description)`
  );
  for (const exp of EXPENSES) {
    const from = new Date(exp.from);
    if (Number.isNaN(from.getTime())) continue;
    const end = exp.to && new Date(exp.to) < now ? new Date(exp.to) : now;
    const months = fullMonthsElapsed(exp.from, end) + 1;
    const amount_grosze = Math.round(exp.amount * 100);
    const description = `Subskrypcja — ${exp.name}`;
    for (let k = 0; k < months; k++) {
      const when = addMonths(from, k);
      insert.run({ occurred_on: localDate(when), description, amount_grosze, source_key: `sub:${exp.name}:${ym(when)}` });
    }
    reprice.run({ amount_grosze, description, like: `sub:${exp.name}:%` });
  }
}

// Generuje naleznosci (do potwierdzenia) dla kazdego dopietego klienta wg umowy:
//   - miesiac domkniecia: 300 zl (wdrozenie) + 100 zl (pierwszy abonament) - placone razem,
//   - kazdy kolejny miesiac kalendarzowy: 100 zl.
// Abonament liczymy po MIESIACACH KALENDARZOWYCH, nie po dniu-rocznicy: klient dopiety
// kiedykolwiek w sierpniu ma 1 wrzesnia gotowa naleznosc za wrzesien (a 1. abonament -
// sierpniowy - stoi razem z wdrozeniem w miesiacu domkniecia).
// #6 - cena klienta: indywidualna z client_pricing albo domyslna PRICING (w groszach)
function clientPrice(row) {
  return {
    onetime: row.onetime_grosze ?? PRICING.oneTime * 100,
    monthly: row.monthly_grosze ?? PRICING.monthly * 100,
  };
}

function syncClientDues() {
  const clients = db
    .prepare(
      `SELECT l.id, l.dopiete_at, p.onetime_grosze, p.monthly_grosze
       FROM leads l LEFT JOIN client_pricing p ON p.lead_id = l.id
       WHERE l.interested = 'dopiete' AND l.dopiete_at IS NOT NULL`
    )
    .all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO client_dues (lead_id, kind, period, amount_grosze)
     VALUES (@lead_id, @kind, @period, @amount_grosze)`
  );
  // Klienci z umowami (klienci.html): abonament liczymy tylko do miesiaca daty konca najpozniejszej
  // umowy - bez tego Kasa generowalaby naleznosci w nieskonczonosc po zakonczeniu wspolpracy.
  // Umowa bez daty konca (open_ended) = brak limitu.
  const contractEnds = new Map(
    db
      .prepare(
        `SELECT cl.lead_id, MAX(c.ends_on) AS last_end, SUM(c.ends_on = '') AS open_ended
         FROM contracts c JOIN clients cl ON cl.id = c.client_id
         WHERE cl.lead_id IS NOT NULL GROUP BY cl.lead_id`
      )
      .all()
      .map((r) => [r.lead_id, r])
  );
  const now = new Date();
  for (const c of clients) {
    const start = new Date(c.dopiete_at);
    if (Number.isNaN(start.getTime())) continue;
    const price = clientPrice(c);
    // umowa "tylko abonament" ma wdrozenie 0 zl - takiej naleznosci nie ma co potwierdzac
    if (price.onetime > 0) insert.run({ lead_id: c.id, kind: "onetime", period: ym(start), amount_grosze: price.onetime });
    const ends = contractEnds.get(c.id);
    const lastPeriod = ends && !ends.open_ended && ends.last_end ? ends.last_end.slice(0, 7) : null;
    // k=0 -> miesiac domkniecia (1. abonament, placony razem z wdrozeniem)
    const monthsSince = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
    for (let k = 0; k <= monthsSince; k++) {
      const period = ym(new Date(start.getFullYear(), start.getMonth() + k, 1));
      if (lastPeriod && period > lastPeriod) break;
      // 0 zl = strona rozliczana w cudzej umowie (billing.js syncPricing) - nie ma czego potwierdzac
      if (price.monthly > 0) insert.run({ lead_id: c.id, kind: "monthly", period, amount_grosze: price.monthly });
    }
  }
  // zmiana ceny klienta przestawia tez naleznosci, ktore jeszcze CZEKAJA na potwierdzenie
  // (potwierdzone to juz historia - te poprawia tylko jawnie setClientPricing z applyConfirmed)
  db.prepare(
    `UPDATE client_dues SET amount_grosze = CASE client_dues.kind
         WHEN 'onetime' THEN COALESCE(p.onetime_grosze, @defOnetime)
         ELSE COALESCE(p.monthly_grosze, @defMonthly) END
     FROM (SELECT l.id AS lead_id, cp.onetime_grosze, cp.monthly_grosze
           FROM leads l LEFT JOIN client_pricing cp ON cp.lead_id = l.id) p
     WHERE p.lead_id = client_dues.lead_id AND client_dues.status = 'pending'
       AND client_dues.amount_grosze <> CASE client_dues.kind
         WHEN 'onetime' THEN COALESCE(p.onetime_grosze, @defOnetime)
         ELSE COALESCE(p.monthly_grosze, @defMonthly) END`
  ).run({ defOnetime: PRICING.oneTime * 100, defMonthly: PRICING.monthly * 100 });
  // naleznosc 0 zl (np. wdrozenie przy umowie "tylko abonament") nie ma czego potwierdzac
  db.prepare("DELETE FROM client_dues WHERE status = 'pending' AND amount_grosze = 0").run();
}

// #4 - data wpisu potwierdzonej naleznosci: wdrozenie + pierwszy abonament (miesiac domkniecia)
// dostaja REALNY dzien dopiecia klienta (nie 1. dnia miesiaca); kolejne miesiace zostaja na "-01"
// jako umowna data "abonament za miesiac X".
function dueOccurredOn(due, dopieteAt) {
  const start = new Date(dopieteAt);
  if (Number.isNaN(start.getTime())) return `${due.period}-01`;
  if (due.kind === "onetime" || due.period === ym(start)) return localDate(start);
  return `${due.period}-01`;
}

// Jednorazowo (i idempotentnie) prostuje daty juz potwierdzonych naleznosci, ktore wpisaly sie
// jako <period>-01 zanim doszedl fix z pkt 4 (np. Psia Lapka: 01.09 -> realne 09.09).
function syncDueDates() {
  const rows = db
    .prepare(
      `SELECT t.id AS tx_id, d.kind, d.period, l.dopiete_at
       FROM client_dues d
       JOIN transactions t ON t.id = d.transaction_id
       JOIN leads l ON l.id = d.lead_id
       WHERE d.status = 'confirmed' AND d.transaction_id IS NOT NULL AND l.dopiete_at IS NOT NULL`
    )
    .all();
  const upd = db.prepare("UPDATE transactions SET occurred_on = @on WHERE id = @id AND occurred_on <> @on");
  for (const r of rows) upd.run({ on: dueOccurredOn(r, r.dopiete_at), id: r.tx_id });
}

function financeSync() {
  db.transaction(() => {
    syncSubscriptions();
    syncClientDues();
    syncDueDates();
  })();
}

// Realne sumy z historii + kontekst (liczba klientow, potencjalny MRR, ile naleznosci czeka).
function summary() {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN category='przychod' THEN amount_grosze END),0) income,
         COALESCE(SUM(CASE WHEN category='wydatek'  THEN amount_grosze END),0) expense
       FROM transactions`
    )
    .get();
  const pendingDues = db.prepare("SELECT COUNT(*) c FROM client_dues WHERE status = 'pending'").get().c;
  const clients = db.prepare("SELECT COUNT(*) c FROM leads WHERE interested = 'dopiete'").get().c;
  const mrrG = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(p.monthly_grosze, ?)), 0) g
       FROM leads l LEFT JOIN client_pricing p ON p.lead_id = l.id WHERE l.interested = 'dopiete'`
    )
    .get(PRICING.monthly * 100).g;
  return {
    income: row.income / 100,
    expense: row.expense / 100,
    balance: (row.income - row.expense) / 100,
    pendingDues,
    clients,
    mrr: mrrG / 100,
  };
}

// Rozdziela kwote w groszach rowno na n osob tak, zeby suma czesci == calosc (reszta z
// dzielenia laduje po 1 groszu na pierwsze osoby).
function splitEven(totalGrosze, n) {
  if (n <= 0) return [];
  const base = Math.trunc(totalGrosze / n);
  let rem = totalGrosze - base * n; // znak zgodny z totalGrosze
  const step = rem >= 0 ? 1 : -1;
  return Array.from({ length: n }, (_, i) => {
    if (rem !== 0) {
      rem -= step;
      return base + step;
    }
    return base;
  });
}

// Podzial zysku per osoba wg umowy zespolu:
//   DZIELI SIE 50/50 (a dokladniej rowno na wszystkich callerow):
//     - abonamenty 100 zl/mies. od klientow (potwierdzone),
//     - reczne przychody (nieprzypisane do konkretnej osoby),
//     - wszystkie koszty (subskrypcja Claude, domeny, NFC z Allegro, ...).
//   NIE DZIELI SIE (zostaje u tego, kto domknal klienta):
//     - 300 zl za wdrozenie klienta (potwierdzone, przypisane po leads.caller).
function perPerson() {
  const people = getCallers(); // [{ display_name, color }]
  const n = people.length;

  const onetimeByPerson = new Map(
    db
      .prepare(
        `SELECT l.caller AS caller, COALESCE(SUM(t.amount_grosze), 0) AS g
         FROM client_dues d
         JOIN transactions t ON t.id = d.transaction_id
         JOIN leads l ON l.id = d.lead_id
         WHERE d.kind = 'onetime' AND d.status = 'confirmed'
         GROUP BY l.caller`
      )
      .all()
      .map((r) => [r.caller, r.g])
  );

  const monthlyG = db
    .prepare(
      `SELECT COALESCE(SUM(t.amount_grosze), 0) g
       FROM client_dues d JOIN transactions t ON t.id = d.transaction_id
       WHERE d.kind = 'monthly' AND d.status = 'confirmed'`
    )
    .get().g;

  // reczne przychody + oplacone rachunki spoza naleznosci (wykup strony, klienci bez leada -
  // source_key 'bill:<id>', patrz billing.js) - dziela sie rowno jak abonamenty
  const manualIncomeG = db
    .prepare(
      `SELECT COALESCE(SUM(amount_grosze), 0) g FROM transactions
       WHERE category = 'przychod' AND (source_key IS NULL OR source_key LIKE 'bill:%')`
    )
    .get().g;

  const expenseG = db.prepare("SELECT COALESCE(SUM(amount_grosze), 0) g FROM transactions WHERE category = 'wydatek'").get().g;

  const sharedIncomeG = monthlyG + manualIncomeG;
  const incShares = splitEven(sharedIncomeG, n);
  const costShares = splitEven(expenseG, n);

  // wdrozenia przypisane do callera spoza aktualnej listy (puste / stare dane) - nie dziela sie,
  // pokazujemy osobno, zeby suma osob + to = bilans
  let assignedOnetimeG = 0;
  const rows = people.map((p, i) => {
    const ownOnetimeG = onetimeByPerson.get(p.display_name) || 0;
    assignedOnetimeG += ownOnetimeG;
    const profitG = ownOnetimeG + incShares[i] - costShares[i];
    return {
      person: p.display_name,
      color: p.color || "",
      onetime: ownOnetimeG / 100,
      sharedIncome: incShares[i] / 100,
      sharedExpense: costShares[i] / 100,
      profit: profitG / 100,
    };
  });

  let totalOnetimeG = 0;
  for (const g of onetimeByPerson.values()) totalOnetimeG += g;

  return {
    splitCount: n,
    monthly: monthlyG / 100,
    manualIncome: manualIncomeG / 100,
    sharedIncome: sharedIncomeG / 100,
    sharedExpense: expenseG / 100,
    unassignedOnetime: (totalOnetimeG - assignedOnetimeG) / 100,
    people: rows,
  };
}

const KIND_LABEL = { onetime: "Wdrożenie", monthly: "Abonament" };

function pendingDuesList() {
  const { ofLead } = appResolver();
  return db
    .prepare(
      `SELECT d.id, d.lead_id, d.kind, d.period, d.amount_grosze, leads.company_name
       FROM client_dues d JOIN leads ON leads.id = d.lead_id
       WHERE d.status = 'pending'
       ORDER BY d.period ASC, leads.company_name ASC`
    )
    .all()
    .map((d) => ({
      app: ofLead(d.lead_id),
      id: d.id,
      lead_id: d.lead_id,
      kind: d.kind,
      period: d.period,
      amount: d.amount_grosze / 100,
      company: d.company_name,
      label: KIND_LABEL[d.kind] || d.kind,
    }));
}

// Rachunek (klienci.html), ktory odpowiada tej naleznosci: wdrozenie <-> rachunek za wykonanie,
// abonament za miesiac X <-> rachunek za abonament X - u klienta podpietego pod tego leada.
// Rachunek laczony (wykonanie + abonament za miesiac) pasuje do obu naleznosci.
function findBillForDue(due) {
  return db
    .prepare(
      `SELECT b.id, b.kind, b.period FROM bills b
       JOIN contracts c ON c.id = b.contract_id
       JOIN clients cl ON cl.id = c.client_id
       WHERE cl.lead_id = @lead_id AND b.status = 'wystawiony'
         AND ((@kind = 'onetime' AND b.kind IN ('wykonanie', 'wykonanie_abonament'))
           OR (@kind = 'monthly' AND b.kind IN ('abonament', 'wykonanie_abonament') AND b.period = @period))
       ORDER BY b.id LIMIT 1`
    )
    .get(due);
}

// Po potwierdzeniu naleznosci w Kasie: pasujacy rachunek -> oplacony. Laczony dopiero, gdy obie
// jego naleznosci (wdrozenie i abonament za ten miesiac) sa juz potwierdzone.
function markBillForDue(due, txId, paidOn) {
  const bill = findBillForDue(due);
  if (!bill) return;
  let refs = [{ due: due.id, own: true }];
  if (bill.kind === "wykonanie_abonament") {
    const other =
      due.kind === "onetime"
        ? db.prepare("SELECT * FROM client_dues WHERE lead_id = ? AND kind = 'monthly' AND period = ?").get(due.lead_id, bill.period)
        : db.prepare("SELECT * FROM client_dues WHERE lead_id = ? AND kind = 'onetime' ORDER BY id LIMIT 1").get(due.lead_id);
    if (!other || other.status !== "confirmed") return;
    refs = [{ due: other.id, own: true }, ...refs];
  }
  db.prepare("UPDATE bills SET status = 'oplacony', paid_on = ?, transaction_id = ?, paid_refs = ? WHERE id = ?").run(
    paidOn || localDate(),
    txId,
    JSON.stringify(refs),
    bill.id
  );
}

// Potwierdzenie naleznosci -> wpis w transactions (przychod) + link. Zwraca { error, status } albo
// { ok, transactionId }. Pasujacy rachunek oznacza sie jako oplacony - "Potwierdz" w Kasie i
// "Oplacony" w karcie klienta to ta sama operacja, bez podwojnych wpisow. skipBillLink: wola
// billing.js markBillPaid, ktory sam ustawia rachunek (moze potwierdzac kilka naleznosci naraz).
function confirmDue(id, by, { skipBillLink = false } = {}) {
  const due = db.prepare("SELECT * FROM client_dues WHERE id = ?").get(id);
  if (!due) return { error: "Nie znaleziono należności", status: 404 };
  if (due.status !== "pending") return { error: "Ta należność jest już rozliczona", status: 400 };

  const lead = db.prepare("SELECT company_name, dopiete_at FROM leads WHERE id = ?").get(due.lead_id);
  const label = due.kind === "onetime" ? "Wdrożenie" : `Abonament ${due.period}`;
  const occurredOn = lead && lead.dopiete_at ? dueOccurredOn(due, lead.dopiete_at) : `${due.period}-01`;

  let txId;
  db.transaction(() => {
    txId = db
      .prepare(
        `INSERT INTO transactions (occurred_on, description, amount_grosze, category, source_key, created_by)
         VALUES (?, ?, ?, 'przychod', ?, ?)`
      )
      .run(occurredOn, `${label} — ${lead ? lead.company_name : "klient"}`, due.amount_grosze, `due:${due.id}`, by || "")
      .lastInsertRowid;
    db.prepare(
      "UPDATE client_dues SET status='confirmed', transaction_id=?, resolved_at=datetime('now'), resolved_by=? WHERE id=?"
    ).run(txId, by || "", id);
    if (!skipBillLink) markBillForDue(due, txId);
  })();
  return { ok: true, transactionId: txId };
}

// Odwrotnosc confirmDue - tylko dla "Cofnij oplacony" przy rachunku (Kasa celowo nie ma
// odpotwierdzania): wpis przychodu znika, naleznosc wraca na liste do potwierdzenia.
function reopenDue(id) {
  const due = db.prepare("SELECT * FROM client_dues WHERE id = ?").get(id);
  if (!due || due.status !== "confirmed") return;
  db.transaction(() => {
    db.prepare(
      "UPDATE client_dues SET status='pending', transaction_id=NULL, resolved_at=NULL, resolved_by=NULL WHERE id=?"
    ).run(id);
    if (due.transaction_id) db.prepare("DELETE FROM transactions WHERE id = ?").run(due.transaction_id);
  })();
}

// #6 - lista dopietych klientow z ich cenami (edycja w Kasie)
function clientsPricingList() {
  return db
    .prepare(
      `SELECT l.id AS lead_id, l.company_name, l.caller, l.dopiete_at, p.onetime_grosze, p.monthly_grosze,
              c.number AS contract_number, cl.id AS client_id
       FROM leads l LEFT JOIN client_pricing p ON p.lead_id = l.id
       LEFT JOIN contracts c ON c.id = p.source_contract_id
       LEFT JOIN clients cl ON cl.lead_id = l.id
       WHERE l.interested = 'dopiete'
       ORDER BY l.dopiete_at DESC, l.company_name COLLATE NOCASE`
    )
    .all()
    .map((r) => {
      const price = clientPrice(r);
      return {
        lead_id: r.lead_id,
        company: r.company_name,
        caller: r.caller || "",
        dopiete_at: r.dopiete_at,
        onetime: price.onetime / 100,
        monthly: price.monthly / 100,
        custom: r.onetime_grosze != null || r.monthly_grosze != null,
        // cena przepisana z podpisanej umowy (billing.js syncLeadPricing) - edycja w karcie klienta
        contract: r.contract_number || null,
        client_id: r.client_id || null,
      };
    });
}

// Zapis ceny klienta. onetimeG/monthlyG: grosze albo null (= domyslna). applyConfirmed = popraw
// tez juz potwierdzone wpisy tego klienta (np. od poczatku placil 250, a wpisalo sie 100).
function setClientPricing(leadId, onetimeG, monthlyG, applyConfirmed, by) {
  const lead = db.prepare("SELECT id, interested FROM leads WHERE id = ?").get(leadId);
  if (!lead) return { error: "Nie znaleziono klienta", status: 404 };

  db.transaction(() => {
    if (onetimeG == null && monthlyG == null) {
      db.prepare("DELETE FROM client_pricing WHERE lead_id = ?").run(leadId);
    } else {
      db.prepare(
        `INSERT INTO client_pricing (lead_id, onetime_grosze, monthly_grosze, updated_by, updated_at)
         VALUES (@leadId, @onetimeG, @monthlyG, @by, datetime('now'))
         ON CONFLICT(lead_id) DO UPDATE SET onetime_grosze = excluded.onetime_grosze,
           monthly_grosze = excluded.monthly_grosze, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).run({ leadId, onetimeG, monthlyG, by: by || "" });
    }
    if (applyConfirmed) {
      const price = clientPrice({ onetime_grosze: onetimeG, monthly_grosze: monthlyG });
      const rows = db
        .prepare("SELECT id, kind, transaction_id FROM client_dues WHERE lead_id = ? AND status = 'confirmed'")
        .all(leadId);
      const updDue = db.prepare("UPDATE client_dues SET amount_grosze = ? WHERE id = ?");
      const updTx = db.prepare("UPDATE transactions SET amount_grosze = ? WHERE id = ?");
      for (const r of rows) {
        const g = r.kind === "onetime" ? price.onetime : price.monthly;
        updDue.run(g, r.id);
        if (r.transaction_id) updTx.run(g, r.transaction_id);
      }
    }
  })();
  financeSync(); // przelicza oczekujace naleznosci wg nowej ceny
  return { ok: true };
}

// "Pomin" - klient nie zaplacil za ten miesiac / zrezygnowal. Nie wraca na liste.
function skipDue(id, by) {
  const info = db
    .prepare(
      "UPDATE client_dues SET status='skipped', resolved_at=datetime('now'), resolved_by=? WHERE id=? AND status='pending'"
    )
    .run(by || "", id);
  if (!info.changes) return { error: "Nie znaleziono należności do pominięcia", status: 404 };
  return { ok: true };
}

module.exports = {
  financeSync,
  summary,
  perPerson,
  pendingDuesList,
  confirmDue,
  reopenDue,
  skipDue,
  clientsPricingList,
  setClientPricing,
  fullMonthsElapsed,
  splitEven,
};
