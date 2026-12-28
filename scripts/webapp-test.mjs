#!/usr/bin/env node
// Test webapp w przeglądarce, na kopii ze zmyślonymi danymi.
//   node scripts/webapp-test.mjs                    testy serwera + strony + klikanie
//   node scripts/webapp-test.mjs --zrzuty DIR       zapisuje też zrzuty (domyślnie w katalogu tymczasowym)
//   node scripts/webapp-test.mjs --cale             zrzuty całych stron, nie tylko pierwszego ekranu
//   node scripts/webapp-test.mjs --tylko kasa,mapa  tylko wybrane strony, bez testów serwera i klikania
//   node scripts/webapp-test.mjs --klik rozmowa     tylko klikanie, którego nazwa zawiera to słowo
// Kopia nie zawiera data/, .env ani kluczy z otoczenia, więc nic nie wyjdzie do Cloudflare ani iCloud.
import { execFile, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "..", "webapp");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : "";
};
const click = arg("--klik");
const only = click ? ["-"] : arg("--tylko").split(",").filter(Boolean); // "-": zadna strona, samo klikanie
const work = mkdtempSync(join(tmpdir(), "webapp-test-"));
const app = join(work, "webapp");
const shots = resolve(arg("--zrzuty") || join(tmpdir(), "webapp-zrzuty"));
const problems = [];
const fail = (msg) => {
  problems.push(msg);
  console.log("  ✗ " + msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = {
  start: "/", aplikacje: "/aplikacje.html", coldcall: "/coldcall.html", nisza: "/niche.html?slug=fryzjerzy", rozmowa: "/script.html?leadId=5",
  mapa: "/mapa.html", karty: "/reviews.html", restauracje: "/restauracje.html", kalendarz: "/kalendarz.html", klienci: "/klienci.html", klient: "/klient.html?id=1",
  kasa: "/kasa.html", rozliczenia: "/kasa.html#rozliczenia", historia: "/kasa.html#historia", podatki: "/kasa.html#podatki", statystyki: "/statystyki.html",
  samouczek: "/baza.html", strony: "/baza.html?tab=strony", pomysly: "/baza.html?tab=pomysly", dokumenty: "/baza.html?tab=dokumenty", login: "/login.html",
};
const CHROME = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));

const freePort = () =>
  new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

let server;
const browsers = [];
async function run() {
  if (!CHROME) throw new Error("Nie znalazłem Chrome. Ustaw CHROME_PATH.");
  if (!existsSync(join(src, "node_modules"))) throw new Error("Najpierw: cd webapp && npm install");
  const skip = new Set(["data", "node_modules", "repo", ".wrangler"]);
  cpSync(src, app, { recursive: true, filter: (f) => { const rel = relative(src, f).split(sep); return !skip.has(rel[0]) && !rel.some((x) => /^\.(env|dev\.vars)/.test(x)); } });
  mkdirSync(join(app, "data"), { recursive: true });

  // tylko to, czego potrzebuje system - zadnych tokenow z terminala
  const env = Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  env.NODE_PATH = join(src, "node_modules"); // paczki czytane z oryginalu, kopia ich nie ma
  // testy serwera, strony i klikanie ida rownolegle; testy maja wlasna baze w pamieci
  const serverTests = only.length ? null : new Promise((done) => {
    execFile(process.execPath, ["--test"], { cwd: app, env: { ...env }, encoding: "utf8", maxBuffer: 1e8 }, (err, stdout) => {
      const count = (k) => new RegExp(`${k} (\\d+)`).exec(stdout)?.[1] || "0";
      console.log(`Testy serwera: przeszło ${count("pass")}, nie przeszło ${count("fail")}`);
      if (err) fail("npm test: " + stdout.split("\n").filter((l) => l.startsWith("✖")).slice(0, 5).join(" | "));
      done();
    });
  });

  const port = await freePort();
  Object.assign(env, { DB_FILE: join(app, "data", "test.db"), PORT: String(port), CLAUDE_BIN: join(app, "server", "assistant", "fake-claude.cjs") });
  const s = spawnSync(process.execPath, [join(here, "webapp-test-dane.cjs"), app], { cwd: app, env, encoding: "utf8" });
  if (s.status !== 0) throw new Error("Dane testowe: " + s.stderr);
  server = spawn(process.execPath, ["server/index.js"], { cwd: app, env, stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  server.stderr.on("data", (d) => (log += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(base + "/login.html").then((r) => r.ok, () => false)) break;
    if (i > 50) throw new Error("Serwer nie wstał: " + log);
    await sleep(200);
  }

  const login = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: '{"username":"sylwester","password":"test"}' });
  const session = /session=([^;]+)/.exec(login.headers.get("set-cookie"))[1];
  const launch = async () => {
    const b = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 25000 });
    browsers.push(b);
    await b.setCookie({ name: "session", value: session, domain: "localhost", path: "/" });
    return b;
  };
  const open = async (browser, path, w = 1440, h = 900) => {
    const p = await browser.newPage();
    p.errs = [];
    p.on("pageerror", (e) => p.errs.push("błąd JS: " + e.message));
    p.on("response", (r) => r.status() >= 400 && !(path === "/login.html" && r.status() === 401) && r.url().startsWith(base) && p.errs.push(r.status() + " " + r.url().replace(base, "")));
    await p.setViewport({ width: w, height: h, isMobile: w < 700, hasTouch: w < 700 });
    await p.goto(base + path, { waitUntil: "load", timeout: 20000 });
    await sleep(900);
    return p;
  };

  mkdirSync(shots, { recursive: true });
  const jobs = Object.entries(PAGES).filter(([n]) => !only.length || only.includes(n)).flatMap(([n, u]) => [[n, u, "komputer", 1440, 900], [n, u, "telefon", 390, 844]]);
  // osobna przegladarka na watek: karta w tle przestaje sie rysowac i zrzut wisi
  const total = jobs.length;
  const pages = Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
    const browser = await launch();
    const guest = await browser.createBrowserContext(); // bez sesji: ekran logowania
    for (let job; (job = jobs.shift()); ) {
      const [name, url, kind, w, h] = job;
      const p = await open(url === "/login.html" ? guest : browser, url, w, h);
      const m = await p.evaluate(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width && r.height && getComputedStyle(e).visibility !== "hidden"; };
        const c = [...document.querySelectorAll("button,a,select,input")].filter(vis);
        const name = (e) => e.innerText || e.title || e.ariaLabel || e.placeholder || e.labels?.length || e.getAttribute("aria-labelledby") || e.querySelector("img[alt]:not([alt=''])");
        return { over: document.documentElement.scrollWidth - innerWidth, noName: c.filter((e) => !name(e)).map((e) => e.outerHTML.slice(0, 70)), leak: /\bundefined\b|\bNaN\b|\[object Object\]/.exec(document.body.innerText)?.[0] };
      });
      const bad = [...new Set(p.errs)];
      if (m.over > 0) bad.push(`wystaje w bok o ${m.over}px`);
      if (m.noName.length) bad.push(`przyciski bez nazwy: ${m.noName.join(" ")}`);
      if (m.leak) bad.push(`na ekranie widać „${m.leak}”`);
      await p.screenshot({ path: join(shots, `${name}-${kind}.png`), fullPage: process.argv.includes("--cale") });
      if (bad.length) fail(`${name} (${kind}): ${bad.join("; ")}`);
      await p.close();
    }
  })).then(() => console.log(`Obejrzane widoki: ${total} (komputer 1440, telefon 390)`));
  const clicking = only.length && !click ? null : launch().then((b) => clicks((...a) => open(b, ...a), base, env));
  await Promise.all([serverTests, pages, clicking]);
  if (log.trim()) fail("Błędy w logu serwera: " + log.trim().slice(0, 400));
}

async function clicks(open, base, env) {
  const step = async (name, fn) => {
    if (click && !name.includes(click)) return;
    try {
      const r = await fn();
      if (r === false) fail(name);
      else console.log("  ✓ " + name);
    } catch (e) {
      fail(`${name}: ${e.message.split("\n")[0]}`);
    }
  };
  const visible = (p, sel) => p.$eval(sel, (e) => !!e.getClientRects().length);

  await step("przełącznik na Starcie filtruje na karty NFC", async () => {
    const p = await open("/");
    await p.click('.app-seg [data-app-value="nfc"]');
    await sleep(600);
    const ok = await p.evaluate(() => document.documentElement.dataset.app === "nfc" && document.querySelector('[data-widget="walk"] a[href^="/mapa.html?ulica="]') && document.querySelectorAll('[data-widget="idle"] a').length === 2 && !document.querySelector(".goal-float:not([hidden]), [data-widget=meet]") && document.querySelector('.app-seg [data-app-value="nfc"]').getAttribute("aria-pressed") === "true");
    await p.click('.app-seg [data-app-value="all"]'); // filtr jest zapamietany w przegladarce
    await p.close();
    return ok;
  });
  for (const [kind, w, h] of [["komputer", 1440, 900], ["telefon", 390, 844]])
    await step(`Start (${kind}): „Tylko moje” włączone, listy się przewijają, szukanie i cel zostają na ekranie`, async () => {
      const p = await open("/", w, h);
      await p.waitForSelector(".widget-list.is-long");
      const mine = await p.evaluate(() => document.getElementById("upcoming-mine-toggle").checked && currentUser && [...document.querySelectorAll('[data-app-part="coldcall"] .upcoming-caller-icon')].every((i) => i.title === currentUser.display_name));
      const list = await p.$eval(".widget-list.is-long", (e) => { e.scrollTop = 80; return e.scrollTop; });
      await p.evaluate(() => scrollTo(0, 700));
      await sleep(400);
      const at = await p.evaluate(() => ["#global-search", "#goal-float"].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom, r.left].map(Math.round); }));
      const goalOff = await p.evaluate(() => isRestDay()); // w weekend celu nie ma
      if (process.argv.includes("--zrzuty")) await p.screenshot({ path: join(shots, `start-nizej-${kind}.png`) });
      await p.close();
      if (!mine || list < 40 || at[0][0] < 0 || at[0][0] > 40) throw new Error(JSON.stringify({ mine, list, at }));
      if (!goalOff && kind === "komputer" && (at[1][1] > h || at[1][1] < h - 60 || at[1][2] > 40)) throw new Error("cel dnia: " + at[1]);
    });
  await step("Restauracje: nowy lokal, odhaczony krok i przypomnienie na Starcie", async () => {
    const p = await open("/restauracje.html");
    await p.waitForSelector(".rest-card");
    await p.type('#rest-add [name="name"]', "Trattoria Testowa");
    await p.click("#rest-add button");
    await p.waitForFunction(() => document.querySelectorAll(".rest-card").length === 2);
    await p.click(".rest-card:last-child summary");
    await p.click('.rest-card:last-child [data-step="umowa"]');
    await p.waitForFunction(() => document.querySelector(".rest-card:last-child .rest-progress b").textContent.startsWith("1/"));
    const still = await p.$eval(".rest-card:last-child details", (d) => d.open);
    if (process.argv.includes("--zrzuty")) await p.screenshot({ path: join(shots, "restauracje-lista.png"), fullPage: true });
    await p.goto(new URL("/", p.url()).href, { waitUntil: "networkidle0" });
    const row = await p.$eval('[data-widget="venue"]', (e) => e.textContent);
    await p.close();
    if (!still || !row.includes("Trattoria Testowa") || !row.includes("Lista stolików")) throw new Error(`${still} ${row}`);
  });
  await step("szukanie leada działa na każdej stronie (numer z +48, notatka i termin w wyniku)", async () => {
    const p = await open("/");
    const lead = await p.evaluate(async () => (await api.get("/api/leads/search?q=500")).find((r) => r.note && r.callback_when && r.kind === "lead"));
    const missing = [];
    for (const [name, url] of Object.entries(PAGES)) {
      if (name === "login" || url.includes("#") || url.includes("?tab=")) continue;
      await p.goto(base + url, { waitUntil: "load" });
      const input = name === "mapa" ? "#map-search" : "#global-search";
      await p.waitForSelector(input, { visible: true, timeout: 5000 }).catch(() => {});
      if (name === "mapa") await p.waitForSelector("#map .leaflet-marker-pane *, #map path", { timeout: 5000 }).catch(() => {});
      await p.type(input, "+48 " + lead.phone);
      const text = await p.waitForSelector(".sr-item", { visible: true, timeout: 3000 }).then((e) => e.evaluate((x) => x.innerText), () => "");
      if (process.argv.includes("--zrzuty") && ["start", "rozmowa", "mapa"].includes(name)) await p.screenshot({ path: join(shots, `szukaj-${name}.png`) });
      if (!text.includes(lead.company_name) || !text.includes(lead.note.slice(0, 20)) || !text.includes("Oddzwonić")) missing.push(`${name}: ${text.slice(0, 40) || "brak wyniku"}`);
    }
    await p.goto(base + PAGES.nisza, { waitUntil: "load" });
    await p.waitForSelector("#leads-tbody tr");
    await p.type("#lead-search", lead.company_name);
    await sleep(500);
    const both = await p.evaluate(() => document.querySelectorAll("#leads-tbody tr").length < 20 && document.querySelector("#lead-search-bar .sr-item"));
    await p.close();
    if (missing.length || !both) throw new Error(missing.join("; ") || "nisza: pole nad tabelą nie filtruje");
  });
  await step("w środku Cold Call nie ma innych aplikacji, a NFC ma swoje dwie zakładki", async () => {
    const p = await open("/coldcall.html");
    const cold = await p.$$eval(".app-switch, [data-app-value]", (e) => e.length);
    await p.goto(base + "/reviews.html", { waitUntil: "load" });
    const nfc = await p.$$eval(".app-switch a", (e) => e.map((a) => a.textContent).join());
    await p.close();
    if (cold || nfc !== "Mapa,Karty") throw new Error(`${cold} ${nfc}`);
  });
  await step("kończące się umowy: Start, Klienci i dzwonek, a „Jak zagadać?” otwiera Claude", async () => {
    const p = await open("/");
    const start = await p.$$eval('[data-widget="contract"] a', (e) => e.length);
    await p.goto(base + "/klienci.html", { waitUntil: "load" });
    await p.waitForSelector(".cl-ending-row");
    const rows = await p.$$eval(".cl-ending-row", (e) => e.length);
    await p.waitForSelector(".claude-open");
    await sleep(500);
    await p.click(".cl-ending-row [data-ask]");
    await sleep(400);
    const chat = await visible(p, ".claude-win");
    await p.click("#notif-bell");
    await sleep(400);
    const bell = await p.$$eval(".notif-day--umowy a", (e) => e.length);
    await p.close();
    if (!start || rows !== start || bell !== start || !chat) throw new Error(JSON.stringify({ start, rows, bell, chat }));
  });
  await step("nisza: plik od scrapera dokłada nowe firmy, pomija znane i pokazuje znaczki", async () => {
    const p = await open("/niche.html?slug=fryzjerzy");
    await p.waitForSelector(".verified-badge");
    const titles = new Set(await p.$$eval(".verified-badge", (e) => e.map((x) => x.title.split(",")[0])));
    for (const t of ["Ręcznie zweryfikowane", "Sprawdzone przez Claude", "Claude nie ma pewności"]) if (!titles.has(t)) throw new Error(`brak znaczka: ${t}`);
    const known = await p.evaluate(async () => (await (await fetch("/api/niches/fryzjerzy/leads")).json())[0].phone);
    await p.click("#settings-btn");
    await p.waitForSelector("#import-csv-btn", { visible: true });
    const csv = join(work, "import.csv");
    writeFileSync(csv, `Firma,Miasto,Telefon,Jakość,Sprawdzone\nZnana,Rozprza,${known},4,claude\nNowa Zmyślona Firma,Rozprza,600 700 811,4,claude\n`);
    await (await p.$("#import-csv-file")).uploadFile(csv);
    await p.waitForFunction(() => /Dodane: 1\. Pominięte, bo już są w aplikacji: 1/.test(document.getElementById("import-csv-info").textContent), { timeout: 5000 });
    const ok = await p.evaluate(() => document.body.textContent.includes("Nowa Zmyślona Firma") || [...document.querySelectorAll("input")].some((i) => i.value === "Nowa Zmyślona Firma"));
    await p.close();
    return ok;
  });
  await step("rozmowa: Pani/Pan, guziki tylko tych profili, które firma ma, i wstawki w edytorze", async () => {
    const p = await open("/script.html?leadId=6");
    const shot = (n) => process.argv.includes("--zrzuty") && p.screenshot({ path: join(shots, `rozmowa-${n}.png`) });
    const text = () => p.$eval("#script-body", (e) => e.textContent);
    const need = (ok, what) => { if (!ok) throw new Error(what); };
    await p.evaluate(() => api.patch("/api/leads/6", { company_name: "Studio Anna Zmyślona", city: "Rozprza", tag_instagram: 1, tag_facebook: 1, tag_booksy: 0, tag_tiktok: 0, tag_youtube: 0 }));
    await p.reload({ waitUntil: "networkidle0" });
    const on = () => p.$$eval('.talk-btn[aria-pressed="true"]', (e) => e.map((b) => b.dataset.gender || b.dataset.platform).join());
    need((await p.$$eval("[data-platform]", (e) => e.map((b) => b.dataset.platform).sort().join())) === "facebook,instagram", "guziki profili");
    need((await on()).startsWith("k,") && !/Pana\/Pani|Pan\/Pani/.test(await text()), "kobieta z nazwy");
    await p.click('[data-platform="facebook"]');
    await p.waitForFunction(() => /profil na Facebooku/.test(document.getElementById("script-body").textContent));
    await shot("pani-facebook");
    await p.click('[data-gender="?"]');
    await p.waitForFunction(() => /Pana\/Pani profil/.test(document.getElementById("script-body").textContent));
    await p.click('em[data-t="gender"]'); // klik w slowo: nie wiem -> Pani -> Pan
    await p.waitForSelector('[data-gender="k"][aria-pressed="true"]');
    await p.click('[data-gender="m"]');
    await p.waitForFunction(() => /Pana profil/.test(document.getElementById("script-body").textContent));
    await p.click("#edit-toggle");
    await p.waitForSelector(".script-block[data-src]");
    await p.click(".script-block[data-src] .script-text");
    await p.waitForSelector(".block-editor .tok");
    await p.type(".block-editor", " Jestem ");
    await p.click('.tok-btn[data-raw="{z miasta}"]');
    await p.keyboard.type(" ");
    await p.click(".tok-btn-forms");
    await p.type(".form-m", "gotowy");
    await p.type(".form-k", "gotowa");
    await p.click(".form-own-add");
    const preview = await p.$eval(".block-preview", (e) => e.textContent);
    need(/Jestem z Rozprzy\s+gotowy$/.test(preview), "podgląd: " + preview.slice(-60));
    await shot("edytor");
    await p.click(".block-save");
    await p.waitForFunction(() => !document.querySelector(".block-editor") && /Jestem z Rozprzy\s+gotowy/.test(document.getElementById("script-body").textContent), { timeout: 5000 });
    need(!p.errs.length, p.errs.join());
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); // przeladowuje strone, wiec edycja znow jest wylaczona
    await sleep(1200);
    await p.click("#edit-toggle");
    await p.waitForSelector(".script-block[data-src]");
    await p.click(".script-block[data-src] .script-text");
    await sleep(400);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth);
    await shot("edytor-telefon");
    await p.click("#edit-toggle");
    await sleep(600);
    await p.evaluate(() => document.getElementById("talk-bar").scrollIntoView());
    await shot("telefon");
    await p.close();
    need(wide <= 390, "szerokość na telefonie: " + wide);
  });
  await step("tryb dzwonienia: strzałki tylko po przefiltrowanych, wynik zapisuje się i otwiera następną", async () => {
    const need = (ok, what) => { if (!ok) throw new Error(what); };
    const shot = (n) => process.argv.includes("--zrzuty") && p.screenshot({ path: join(shots, `dzwonienie-${n}.png`) });
    const p = await open("/niche.html?slug=kosmetyczki");
    await p.waitForSelector("#leads-tbody tr[data-id]");
    await p.evaluate(() => { filters.interested = ["nieruszone"]; sortState = { id: "x", field: "company_name", dir: "desc" }; renderLeads(); });
    const ids = await p.$$eval("#leads-tbody tr[data-id]", (e) => e.map((r) => r.dataset.id));
    need(ids.length > 5 && ids.length < 60, "filtr w tabeli: " + ids.length);
    const href = await p.evaluate(() => { const a = document.querySelectorAll(".phone-call-btn")[1]; a.removeAttribute("target"); return a.getAttribute("href"); });
    need(href.includes("lista=kosmetyczki"), href);
    const at = async (i, act) => {
      if (act) await Promise.all([p.waitForNavigation(), act()]);
      await p.waitForSelector(".call-bar:not([hidden])");
      await p.waitForSelector(".queue-pos");
      const now = new URL(p.url()).searchParams.get("leadId");
      need(now === ids[i], `miejsce ${i}: jest ${now}, ma być ${ids[i]}`);
      need((await p.$eval(".queue-pos", (e) => e.textContent)) === `${i + 1} z ${ids.length}`, "licznik");
    };
    const lead = (i) => p.evaluate((id) => api.get("/api/leads/" + id), ids[i]);
    const tries = (i) => p.evaluate((id) => api.get(`/api/leads/${id}/attempts`), ids[i]);
    await at(1, () => p.evaluate(() => document.querySelectorAll(".phone-call-btn")[1].click()));
    await sleep(600);
    await shot("komputer");
    await at(0, () => p.click(".queue-arrow-prev"));
    need(await p.$eval(".queue-arrow-prev", (e) => e.disabled), "pierwsza firma: strzałka w lewo ma być wyłączona");
    await at(1, () => p.keyboard.press("ArrowRight"));
    await p.type("#panel-note-input", "Notatka w pół słowa");
    await p.keyboard.press("ArrowRight"); // w notatce strzalka rusza kursorem, a nie lista
    await at(2, () => p.click(".queue-arrow-next"));
    need((await lead(1)).notes_list[0]?.content === "Notatka w pół słowa", "notatka nie zapisała się przy przejściu");
    await at(3, () => p.click('[data-result="no"]'));
    let l = await lead(2);
    need(l.answered === "Nie" && l.interested === "nieruszone" && l.caller === "Sylwester" && (await tries(2)).length === 1, "nie odebrał: " + JSON.stringify([l.answered, l.interested, l.caller]));
    await p.waitForSelector(".toast.in");
    await shot("nastepna");
    const head = await p.$eval("#call-head", (e) => [e.querySelector("h1").textContent, e.querySelector("p").textContent.trim(), e.querySelector("a[href^='tel:+48']").textContent]);
    const firm = await lead(3);
    need(head[0] === firm.company_name && head[1].startsWith(firm.city) && head[2] === firm.phone, "nagłówek: " + head.join(" | "));
    await p.click(".best-time-map summary");
    need(await p.evaluate(() => document.querySelectorAll(".best-time-card tbody tr").length === 6 && document.querySelector(".best-time-card .is-best") && /z \d/.test(document.querySelector(".best-time-card small").parentElement.closest("tbody").textContent)), "mapa pory dzwonienia");
    await shot("pora");
    await at(2, () => p.click(".queue-arrow-prev"));
    await at(3, () => p.click('[data-result="no"]')); // drugi telefon do tej samej firmy
    need((await tries(2)).length === 2, "druga próba się nie dopisała");
    await p.evaluate((id) => api.patch("/api/leads/" + id, { callback_when: "2026-01-02" }), ids[3]);
    await at(4, () => p.click('[data-result="refused"]'));
    l = await lead(3);
    need(l.answered === "Tak" && l.interested === "nie" && !l.callback_when && l.called_at, "nie chce");
    await p.click('[data-result="later"]');
    await p.waitForSelector(".term-pop [data-callback-day]");
    await shot("oddzwonic");
    await p.click(".term-pop [data-callback-nav='1']");
    await p.evaluate(() => document.querySelectorAll("[data-callback-day]")[9].click());
    await at(5, () => p.click("[data-callback-save]"));
    l = await lead(4);
    need(l.interested === "oddzwon_my" && /-10$/.test(l.callback_when), "oddzwonić");
    await p.click('[data-result="meet"]');
    await p.waitForSelector(".term-pop");
    await p.click(".term-pop .term-nav:last-of-type");
    await p.evaluate(() => document.querySelectorAll(".term-day:not(.empty)")[9].click());
    await p.evaluate(() => [...document.querySelectorAll("[data-term-hour]")].find((b) => !b.disabled).click());
    await p.waitForFunction(() => panelLead.google_term && panelLead.interested === "google_meet" && panelLead.answered === "Tak", { timeout: 5000 });
    await at(5);
    for (const [w, h, n] of [[1280, 720, "maly-laptop"], [1024, 768, "tablet"], [390, 844, "telefon"]]) {
      await p.setViewport({ width: w, height: h, isMobile: w < 700, hasTouch: w < 700 });
      await p.reload({ waitUntil: "networkidle0" });
      const m = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { wide: document.documentElement.scrollWidth, left: r(".queue-arrow-prev").right - r(".script-main").left, right: r(".script-layout").right - r(".queue-arrow-next").left, mid: r(".queue-arrow-next").top + r(".queue-arrow-next").height / 2 - innerHeight / 2 }; });
      await shot(n);
      await p.click(".best-time-map summary");
      if (w < 700) await shot("telefon-pora");
      need(await p.evaluate(() => document.querySelector(".best-time-card table").getBoundingClientRect().right <= document.querySelector(".best-time-card").getBoundingClientRect().right), n + ": mapa pory wystaje z karty");
      m.wide = Math.max(m.wide, await p.evaluate(() => document.documentElement.scrollWidth));
      need(m.wide <= w && m.left <= 0 && m.right <= 0 && Math.abs(m.mid) < 2, `${n}: ${JSON.stringify(m)}`);
    }
    await p.goto(base + "/script.html?leadId=5", { waitUntil: "networkidle0" });
    need(await p.$eval(".queue-arrow-next", (e) => e.hidden), "bez listy strzałek ma nie być");
    await p.evaluate(() => { const get = api.get; api.get = async (u) => (u.endsWith("/best-time") ? { ...(await get(u)), window: null, most: 4, need: 12, lead_pickups: [] } : get(u)); return renderBestTime(); });
    need(/po 12 telefonach.*jest 4/.test(await p.$eval("#best-time", (e) => e.textContent)), "tekst, gdy danych jest za mało");
    await shot("malo-danych");
    need(!p.errs.length, p.errs.join());
    await p.close();
  });
  await step("dzwonek otwiera i zamyka powiadomienia", async () => {
    const p = await open("/klienci.html");
    await p.click("#notif-bell");
    await sleep(500);
    const opened = await p.$$eval(".notif-item", (e) => e.length);
    await p.keyboard.press("Escape");
    await sleep(300);
    const closed = !(await p.$(".notif-panel")) || !(await visible(p, ".notif-panel"));
    await p.close();
    return opened > 0 && closed;
  });
  await step("telefon: przycisk przy profilu prowadzi do Bazy", async () => {
    const p = await open("/", 360, 740);
    await p.waitForSelector(".baza-link");
    await sleep(300);
    await Promise.all([p.waitForNavigation(), p.click(".baza-link")]);
    const ok = p.url().endsWith("/baza.html");
    await p.close();
    return ok;
  });
  await step("dodanie pomysłu", async () => {
    const p = await open("/baza.html?tab=pomysly");
    const count = () => p.$$eval(".idea-card", (e) => e.length);
    const before = await count();
    await p.type(".idea-form input", "Pomysł z testu");
    await p.click(".idea-form .btn");
    await sleep(500);
    const after = await count();
    await p.close();
    return after === before + 1;
  });
  await step("nowy wpis w Kasie z wybraną aplikacją", async () => {
    const p = await open("/kasa.html#historia");
    const r = await p.evaluate(async () => {
      const d = new Date().toISOString().slice(0, 10);
      const res = await fetch("/api/transactions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ occurred_on: d, description: "Test", amount: "50", category: "przychod", app: "nfc" }) });
      return res.ok;
    });
    await p.close();
    return r;
  });
  await step("Kasa: stary link do rachunków trafia do „Do rozliczenia”, a „Pieniądze przyszły” zdejmuje wpłatę z listy", async () => {
    const p = await open("/klienci.html#rachunki");
    await sleep(600);
    if (!p.url().endsWith("/kasa.html#rozliczenia")) throw new Error("zły adres: " + p.url());
    const count = () => p.$$eval(".settle-row", (e) => e.length);
    const before = await count();
    const bill = await p.$eval(".settle-row [data-paid]", (b) => (b.click(), !document.getElementById("paid-modal").classList.contains("hidden")));
    if (bill) await p.click("#paid-save");
    await sleep(700);
    const after = await count();
    await p.close();
    if (after !== before - 1) throw new Error(`było ${before}, jest ${after}`);
  });
  await step("Claude: logowanie, pytanie, odpowiedź z linkiem, przerwanie i wiadomość drugiej osoby", async () => {
    const p = await open("/kalendarz.html");
    const stale = await p.$$eval("script[src], link[rel=stylesheet]", (els) => els.map((e) => e.src || e.href).filter((u) => u.startsWith(location.origin) && !u.includes("?v=")));
    if (stale.length) throw new Error("bez numeru wersji (po aktualizacji zostanie stary plik): " + stale.join(", "));
    await p.click(".claude-open");
    await p.waitForSelector(".claude-login", { timeout: 8000 });
    if (process.argv.includes("--zrzuty")) await p.screenshot({ path: join(shots, "claude-konto.png") });
    await p.evaluate(() => (window.open = () => null)); // nie otwieramy prawdziwej strony Claude
    await p.click('[data-do="login"]');
    await p.waitForSelector('.claude-link a[href^="https://claude.ai/"]', { visible: true });
    await p.type(".claude-code input", "kod#z-atrapy");
    await p.keyboard.press("Enter");
    await p.waitForSelector(".claude-chips button", { visible: true });
    await p.click(".claude-chips button");
    await p.waitForSelector('.claude-msg.is-assistant a[href="/kalendarz.html"]', { timeout: 10000 });
    if (process.argv.includes("--zrzuty")) await p.screenshot({ path: join(shots, "claude-komputer.png") });
    await p.waitForSelector('.claude-form button[title="Wyślij"]');
    await p.type(".claude-form textarea", "TEST_WOLNO");
    await p.keyboard.press("Enter");
    await p.waitForSelector('.claude-form button[title="Przerwij"]');
    await sleep(1200);
    await p.click(".claude-form button");
    await p.waitForSelector(".claude-error", { timeout: 5000 });
    const text = await p.$eval(".claude-error", (e) => e.textContent);
    await p.close();
    const q = await open("/kasa.html", 390, 844);
    await q.click(".claude-open");
    await q.waitForSelector(".claude-msg.is-user");
    spawnSync(process.execPath, ["server/scripts/claude-login.js", "nikodem"], { cwd: app, env });
    const other = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: '{"username":"nikodem","password":"test"}' });
    await fetch(base + "/api/assistant/messages", { method: "POST", headers: { "content-type": "application/json", cookie: other.headers.get("set-cookie").split(";")[0] }, body: '{"text":"Kto dzwoni do barbera?"}' }).then((r) => r.text());
    await q.waitForFunction(() => document.querySelector(".claude-msg.is-other small")?.textContent === "Nikodem" && !document.querySelector(".claude-status"), { timeout: 10000 });
    await sleep(400);
    if (process.argv.includes("--zrzuty")) await q.screenshot({ path: join(shots, "claude-telefon.png") });
    await q.close();
    return text.startsWith("Przerwane");
  });
  await step("kalendarz: „Zaległe telefony” pokazuje całą listę", async () => {
    const p = await open("/kalendarz.html", 390, 844);
    await p.waitForSelector(".cal-summary-late");
    const count = await p.$eval(".cal-summary-late", (b) => Number(/\d+/.exec(b.textContent)[0]));
    await p.click(".cal-summary-late");
    await sleep(900);
    const rows = await p.$$eval(".cal-detail-row", (r) => r.length);
    const top = await p.$eval(".cal-detail-head", (e) => e.getBoundingClientRect().top);
    if (process.argv.includes("--zrzuty")) await p.screenshot({ path: join(shots, "zalegle-telefon.png") });
    await p.close();
    if (rows !== count || top < 0 || top > 700) throw new Error(`licznik ${count}, wierszy ${rows}, góra ${Math.round(top)}`);
  });
  await step("profil: każde tło ma swój plik, a wybór zostaje po odświeżeniu", async () => {
    const p = await open("/statystyki.html");
    await p.evaluate(() => openProfileModal());
    await p.waitForSelector("[data-bg-value]");
    const missing = await p.evaluate(async () => {
      const drawn = ["zorza", "zachod", "czarne"]; // rysuje je sam CSS
      const keys = BACKGROUNDS.map((b) => b[0]).filter((k) => !drawn.includes(k));
      const ok = await Promise.all(keys.map((k) => fetch(`/img/tla/${k}.svg`).then((r) => r.ok)));
      return keys.filter((_, i) => !ok[i]);
    });
    if (missing.length) throw new Error("brak pliku: " + missing.join(", "));
    await p.$eval('[data-bg-value="gory"]', (b) => b.click());
    if (process.argv.includes("--zrzuty")) {
      await p.$eval(".bg-pick", (e) => e.scrollIntoView({ block: "center" }));
      await sleep(400);
      await p.screenshot({ path: join(shots, "tla-komputer.png") });
    }
    await p.reload({ waitUntil: "networkidle0" });
    const bg = await p.evaluate(() => [document.documentElement.dataset.bg, getComputedStyle(document.documentElement).getPropertyValue("--bg-img")].join(" "));
    await p.evaluate(() => localStorage.removeItem("app-bg"));
    await p.close();
    if (!/^gory .*gory\.svg/.test(bg)) throw new Error(bg);
  });
  await step("mapa: szukanie otwiera firmę, a „Zrób kartę” wypełnia formularz", async () => {
    const p = await open("/mapa.html?punkt=osm:3");
    await sleep(600);
    if (!(await visible(p, "#map-detail"))) throw new Error("adres ?punkt= nie otworzył firmy");
    await p.type("#map-search", "Testowa 5");
    await sleep(400);
    await p.click(".map-search-results button");
    await sleep(500);
    const href = await p.$eval('.map-detail-links a[href*="reviews.html"]', (e) => e.getAttribute("href"));
    await p.close();
    const q = await open(href);
    const [name, slug] = await q.evaluate(() => ["rv-business", "rv-slug"].map((id) => document.getElementById(id).value));
    await q.close();
    if (!name || !slug) throw new Error(`pusty formularz po wejściu z ${href}`);
  });
  await step("przypomnienie: dodane w Kalendarzu i przez Claude jest w dzwonku i na Starcie, a „Zrobione” je zdejmuje", async () => {
    const p = await open("/kalendarz.html");
    await p.click(".cal-day--today");
    await p.waitForSelector("#cal-add");
    await p.type('#cal-add [name="title"]', "Oddać klucze do studia");
    const picture = (page, name) => process.argv.includes("--zrzuty") && page.screenshot({ path: join(shots, `przypomnienie-${name}.png`) });
    // godzina: klikniecie w siatke albo wpisanie z klawiatury; "dla nas obu" zamiast domyslnego "dla mnie"
    await p.click('#cal-add [name="time"]');
    await p.click('#cal-add [data-h="14"]');
    await p.click('#cal-add [data-m="30"]');
    const clicked = await p.$eval('#cal-add [name="time"]', (e) => e.value);
    await p.click('#cal-add [name="time"]', { clickCount: 3 });
    await p.type('#cal-add [name="time"]', "930");
    await p.click('#cal-add [name="who"][value="both"]');
    await picture(p, "formularz");
    await p.click('#cal-add button[type="submit"]');
    await p.waitForSelector(".cal-reminder", { timeout: 8000 });
    const saved = await p.$eval(".cal-reminder", (e) => e.textContent.replace(/\s+/g, " "));
    if (clicked !== "14:30" || !saved.includes("09:30") || !saved.includes("dla nas obu")) throw new Error(`godzina z siatki: ${clicked}, zapisane: ${saved}`);
    // Claude zapisuje na dzis, otwarty Kalendarz pokazuje to bez odswiezania
    const today = await p.evaluate(() => todayIso);
    await p.click(".claude-open");
    await p.waitForSelector(".claude-form textarea", { visible: true, timeout: 8000 });
    await p.type(".claude-form textarea", "TEST_PRZYPOMNIJ " + today);
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => document.querySelectorAll(".cal-reminder").length === 2, { timeout: 12000 });
    await picture(p, "claude");
    if (p.errs.length) throw new Error(p.errs.join());
    await p.close();

    const q = await open("/kalendarz.html?dzien=" + today, 390, 844);
    await q.waitForSelector(".cal-reminder");
    await q.$eval(".cal-day-detail, #cal-add", (e) => e.scrollIntoView());
    await sleep(500);
    await picture(q, "telefon");
    await q.evaluate(() => scrollTo(0, 0));
    await q.click("#notif-bell");
    await q.waitForSelector(".notif-done");
    await q.$eval(".notif-done", (e) => e.scrollIntoView({ block: "center" }));
    await sleep(400);
    await picture(q, "dzwonek");
    const before = (await q.$$(".notif-done")).length;
    await q.click(".notif-done");
    await q.waitForSelector(".notif-row.is-done");
    await q.waitForFunction(() => document.querySelectorAll(".cal-reminder.is-done").length === 1, { timeout: 5000 });
    await q.close();

    const s = await open("/");
    await s.waitForSelector(".widget-icon--reminder");
    const start = await s.$$eval(".widget-icon--reminder", (e) => e[0].closest(".widget, section").textContent);
    await s.$eval(".widget-icon--reminder", (e) => e.scrollIntoView({ block: "center" }));
    await sleep(400);
    await picture(s, "start");
    if (s.errs.length) throw new Error(s.errs.join());
    await s.close();
    if (before !== 2 || !/klucze|Zmyślonego/.test(start)) throw new Error(`w dzwonku ${before}, na Starcie: ${start.slice(0, 120)}`);
  });
  await step("kalendarz: klik w dzień pokazuje szczegóły", async () => {
    const p = await open("/kalendarz.html");
    await p.click(".cal-day--today");
    await sleep(300);
    const ok = await visible(p, ".cal-day-detail");
    const overlap = await p.$$eval(".cal-day", (e) => {
      const r = e.map((x) => x.getBoundingClientRect());
      return r.some((x, i) => i && Math.abs(x.top - r[i - 1].top) < 2 && x.left < r[i - 1].right - 1);
    });
    if (overlap) throw new Error("dni nachodzą na siebie");
    await p.close();
    return ok;
  });
}

try {
  await run();
} catch (e) {
  fail(e.message);
} finally {
  await Promise.all(browsers.map((b) => b.close().catch(() => {})));
  if (server) {
    const gone = new Promise((r) => server.once("exit", r));
    server.kill();
    await gone;
  }
}
console.log(`\nZrzuty: ${shots}\nKopia testowa (można usunąć): ${work}`);
console.log(problems.length ? `Problemy: ${problems.length}` : "Wszystko działa.");
process.exit(problems.length ? 1 : 0);
