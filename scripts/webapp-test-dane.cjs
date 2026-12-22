// Zmyślone dane do testów webapp. Uruchamia go scripts/webapp-test.mjs na KOPII w katalogu
// tymczasowym: node webapp-test-dane.cjs <folder kopii>. Nigdy nie wskazuj prawdziwego webapp/.
const path = require("path");
const root = path.resolve(process.argv[2] || "");
if (!process.argv[2] || !process.env.DB_FILE || path.dirname(process.env.DB_FILE) !== path.join(root, "data")) {
  console.error("Brak DB_FILE w folderze kopii, przerywam.");
  process.exit(1);
}
const db = require(path.join(root, "server/db.js"));
const { hashPassword } = require(path.join(root, "server/auth.js"));

const pad = (n) => String(n).padStart(2, "0");
const iso = (days, h = 0, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(h)}:${pad(m)}`;
};
const day = (days) => iso(days).slice(0, 10);
let seed = 7;
const rnd = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 8) % n;
const insert = (table, row) => {
  const k = Object.keys(row);
  return db.prepare(`INSERT INTO ${table}(${k.join(",")}) VALUES(${k.map(() => "?").join(",")})`).run(...Object.values(row)).lastInsertRowid;
};

const NICHES = [["Fryzjerzy", "fryzjerzy", "#6090e0", 120], ["Kosmetyczki", "kosmetyczki", "#e15a97", 90], ["Fotografowie", "fotografowie", "#a066e0", 40], ["Groomerzy", "groomerzy", "#5cb85c", 30], ["Stomatolodzy", "stomatolodzy", "#0e86d4", 25]];
const W1 = ["Salon", "Studio", "Atelier", "Pracownia", "Gabinet", "Strefa"];
const W2 = ["Aurora", "Pod Lipą", "Bella", "Nova", "Kaprys", "Zorza", "Jaśmin", "Forma", "Metro", "Laguna", "Iskra", "Perła", "Czar", "Harmonia"];
const CITIES = ["Bełchatów", "Piotrków Trybunalski", "Tomaszów Mazowiecki", "Radomsko", "Opoczno"];
const STATUSES = ["nieruszone", "nieruszone", "nieruszone", "nieruszone", "nie", "nie", "nie", "oczekiwanie", "oddzwon_my", "my_dzwonimy", "sms", "mail", "google_meet", "closing", "dopiete", "brak_wlasciciela", "strona", "zamkniete"];

db.transaction(() => {
  for (const [username, role, display_name, avatar, color] of [["sylwester", "user", "Sylwester", "🦊", "#6090e0"], ["nikodem", "user", "Nikodem", "🐻", "#e0935c"], ["root", "admin", "Root", "⚙️", "#888"]])
    insert("users", { username, password_hash: hashPassword("test"), role, display_name, avatar, color });

  const won = [];
  for (const [name, slug, color, count] of NICHES) {
    const niche_id = insert("niches", { name, slug, color });
    for (let k = 0; k < count; k++) {
      const st = STATUSES[rnd(STATUSES.length)];
      const called = !["nieruszone", "strona", "zamkniete"].includes(st);
      const who = called ? (rnd(2) ? "Sylwester" : "Nikodem") : "";
      const at = called ? iso(-rnd(40), 9 + rnd(9), rnd(60)) : null;
      const company_name = `${W1[rnd(6)]} ${W2[rnd(14)]} ${k + 1}`;
      const id = insert("leads", {
        niche_id, company_name, city: CITIES[rnd(5)], phone: `500 ${100 + rnd(900)} ${100 + rnd(900)}`, quality: String(1 + rnd(5)), has_social: "Nie",
        tag_instagram: rnd(2), tag_facebook: rnd(2), tag_booksy: rnd(2), answered: called ? (rnd(3) ? "Tak" : "Nie") : "", interested: st, caller: who,
        callback_when: ["oczekiwanie", "oddzwon_my", "my_dzwonimy"].includes(st) ? day(rnd(9) - 3) : "",
        google_term: st === "google_meet" ? iso(rnd(8) - 1, 10 + rnd(8)) : "", google_term_by: who, called_at: at,
        dopiete_at: st === "dopiete" ? iso(-10 - rnd(80), 12) : null, open_time: "09:00", close_time: "17:00", research_notes: "4,8 gwiazdki, 120 opinii",
        social_check: ["", "claude", "niepewne"][k % 3], social_verified: k % 7 === 0 ? 1 : 0,
      });
      if (called) {
        insert("lead_call_attempts", { lead_id: id, happened_at: at.replace("T", " ") + ":00", created_by: who, outcome: rnd(3) ? "odebral" : "nie" });
        if (rnd(2)) insert("lead_notes", { lead_id: id, content: "Właścicielka prosi o telefon po 14, zainteresowana stroną z cennikiem." });
      }
      if (st === "dopiete") won.push([id, company_name, name]);
    }
  }
  for (let i = 0; i < 14; i++) {
    const cost = i % 4 === 3;
    insert("transactions", { occurred_on: day(-i * 6), description: cost ? "Subskrypcja narzędzia" : `Abonament, klient ${i + 1}`, amount_grosze: cost ? 9996 : i % 5 ? 10000 : 30000, category: cost ? "wydatek" : "przychod", created_by: "Sylwester", app: ["coldcall", "coldcall", "nfc", ""][i % 4] });
  }
  won.slice(0, 8).forEach(([lead_id, name, niche], i) => {
    const client_id = insert("clients", { lead_id, name, legal_name: `${name} Test`, owner_name: "Anna Testowa", address: "ul. Testowa 1", phone: "500 100 200", email: "test@example.com", city: "Bełchatów", niche, source: i === 2 ? "nfc" : "" });
    insert("contracts", { client_id, number: `${i + 1}/2026`, signed_on: day(-90), starts_on: day(-85), ends_on: day(i * 45 - 20), status: i % 5 === 4 ? "wyslana" : "podpisana", variant: "basic", onetime_grosze: 30000, monthly_grosze: 10000, sites: JSON.stringify([{ name, domain: `przyklad${i + 1}.pl` }]) });
  });
  const PIN = ["nieruszone", "nieruszone", "nieruszone", "nieruszone", "nie", "brak_wlasciciela", "dopiete"];
  for (let i = 0; i < 160; i++) {
    const status = PIN[rnd(PIN.length)];
    insert("map_pins", { osm_id: `node/${i + 1}`, name: `${W1[rnd(6)]} ${W2[rnd(14)]} ${i + 1}`, category: ["florist", "cafe", "restaurant"][rnd(3)], lat: 51.395 + rnd(200) / 10000, lng: 19.67 + rnd(500) / 10000, address: `ul. Testowa ${i + 1}`, street: ["Testowa", "Długa", "Rynek"][i % 3], status, caller: status === "nieruszone" ? "" : "Nikodem", last_visited_at: status === "nieruszone" ? null : iso(-rnd(20), 12) });
  }
  for (let i = 0; i < 5; i++) insert("review_links", { slug: `test${i}`, business_name: `Salon Testowy ${i + 1}`, tagline: "Dziękujemy!", google_review_url: "https://example.com", logo_emoji: "💈", scan_count: i === 4 ? 0 : 20 + rnd(60), click_count: i === 4 ? 0 : rnd(20), created_at: `${iso(-60, 12).slice(0, 10)} 12:00:00`, last_scan_on: i === 4 ? "" : iso(i === 3 ? -30 : -2, 12).slice(0, 10) });
  insert("ideas", { title: "Karty NFC dla restauracji", note: "Na stoliku, od razu do opinii.", status: "nowy", created_by: "Nikodem" });
})();
process.exit(0);
