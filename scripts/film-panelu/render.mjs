// Film o panelu rezerwacji: nagrywa prawdziwy panel na zmyślonych danych (mock.js), klatka po klatce, z napisami, kamerą, muzyką i dźwiękami.
//   node scripts/film-panelu/render.mjs --styl=katalog [--scenariusz=telefon] [--podglad] [--glos=folder] [--wynik=nazwa.mp4]
//   --styl: plik w style/ (wygląd, tempo, muzyka). --scenariusz: plik w scenariusze/ (kroki); bez niego kroki daje styl.
//   --podglad: bez filmu, tylko jeden zrzut na krok w wynik/shots/ (ok. pół minuty). --glos: folder z 00.wav, 01.wav… po jednym na krok.
// Najpierw zbuduj stronę: bash clients/sklepy/active/alticcio/build.sh. Wymaga Node 22+, ffmpeg i Chrome (inna ścieżka: CHROME=…).
// Czcionka: Helvetica Bold z systemu (inna: CZCIONKA=ścieżka.ttf). Zasady montażu: .claude/skills/montaz/SKILL.md.
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serwer.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const WY = join(HERE, 'wynik');
const puppeteer = createRequire(join(REPO, 'x.js'))('puppeteer-core');
const TERAZ = '2026-12-30T18:10:00+01:00';
const STYL = process.argv.find((a) => a.startsWith('--styl='))?.slice(7) ?? 'katalog';
const S = (await import(`./style/${STYL}.mjs`)).default;
const FPS = 30, DT = 1000 / FPS;
const [CW, CH] = S.kadr, [OX, OY, W, H] = S.okno, PW = S.panel, BAZA = W / PW, PH = Math.round(H / BAZA);
const podglad = process.argv.includes('--podglad');
const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const GLOS = arg('glos');
const SCENARIUSZ = arg('scenariusz');
const kroki = SCENARIUSZ ? (await import(`./scenariusze/${SCENARIUSZ}.mjs`)).default : S.kroki;
const WYNIK = arg('wynik') ?? `${SCENARIUSZ ?? 'film'}-${STYL}.mp4`;
const BIT = S.bit;                                             // jedno uderzenie muzyki = 18 klatek

function zegar(baza) {
  const Prawdziwa = Date;
  let teraz = 0, nr = 0;
  const timery = new Map();
  let klatki = [];
  window.Date = class extends Prawdziwa {
    constructor(...a) { if (a.length) super(...a); else super(baza + teraz); }
    static now() { return baza + teraz; }
  };
  performance.now = () => teraz;
  window.setTimeout = (f, ms = 0, ...a) => { timery.set(++nr, { f, kiedy: teraz + ms, a }); return nr; };
  window.setInterval = (f, ms = 0, ...a) => { timery.set(++nr, { f, kiedy: teraz + ms, co: Math.max(1, ms), a }); return nr; };
  window.clearTimeout = window.clearInterval = (id) => timery.delete(id);
  window.requestAnimationFrame = (f) => { klatki.push(f); return klatki.length; };
  const start = new WeakMap();
  window.__krok = (dt) => {
    teraz += dt;
    for (const [id, t] of [...timery]) {
      if (t.kiedy > teraz || !timery.has(id)) continue;
      if (t.co) t.kiedy += t.co; else timery.delete(id);
      if (typeof t.f === 'function') t.f(...t.a);
    }
    const f = klatki; klatki = []; f.forEach((x) => x(teraz));
    for (const a of document.getAnimations()) {
      if (!start.has(a)) { start.set(a, teraz); a.pause(); }
      const minelo = teraz - start.get(a);
      if (minelo >= a.effect.getComputedTiming().endTime) a.finish(); else a.currentTime = minelo;
    }
  };
}

const ease = (p) => 1 - (1 - Math.min(1, Math.max(0, p))) ** 3;
const miekko = (p) => { p = Math.min(1, Math.max(0, p)); return p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2; };
const mix = (a, b, p) => a + (b - a) * p;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const srv = await start();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'C:/Program Files/Google/Chrome/Application/chrome.exe'), headless: 'new',
  args: ['--lang=pl-PL', '--font-render-hinting=none', '--force-color-profile=srgb', '--hide-scrollbars'],
});
const page = await browser.newPage();
const bledy = [];
page.on('pageerror', (e) => bledy.push(e.message));
await page.emulateTimezone('Europe/Warsaw');
await page.setViewport({ width: CW, height: CH });
await page.evaluateOnNewDocument(zegar, Date.parse(TERAZ));
await page.evaluateOnNewDocument((c) => { window.CFG = c; }, { px: 94, min: 76, max: 1800, PW, PH, okno: S.okno, spozniony: Boolean(S.spozniony), ...S.napisy });
await page.goto(srv.url + '/scena.html', { waitUntil: 'load' });
await page.addStyleTag({ content: S.css });
const ramkaEl = await page.waitForSelector('iframe', { timeout: 10000 });
const panel = await ramkaEl.contentFrame();
const spij = (ms) => new Promise((r) => setTimeout(r, ms));
await spij(1500);
for (let i = 0; i < 100; i++) { await panel.evaluate((d) => window.__krok(d), 50); await spij(5); }
await panel.addStyleTag({ content: '*{caret-color:transparent!important} ::-webkit-scrollbar{display:none}' });
await page.evaluate(() => document.fonts.ready.then(() => 1));
await panel.evaluate(() => document.fonts.ready.then(() => 1));

/** Prostokąt elementu (albo suma kilku) w pikselach panelu; null, gdy nie ma. */
const miara = (lista) => panel.evaluate((lista) => {
  const znajdz = ({ s, t, w }) => {
    const el = [...document.querySelectorAll(s)].find((e) => !t || e.textContent.includes(t));
    return el && w ? el.querySelector(w) : el;
  };
  const r = lista.map(znajdz).filter(Boolean).map((e) => e.getBoundingClientRect()).filter((b) => b.width);
  if (r.length !== lista.length) return null;
  const x = Math.min(...r.map((b) => b.left)), y = Math.min(...r.map((b) => b.top));
  return { x, y, w: Math.max(...r.map((b) => b.right)) - x, h: Math.max(...r.map((b) => b.bottom)) - y };
}, lista);

const PELNY = { x: 0, y: 0, k: BAZA };
function kadrDo(r, maxZoom = 2.1) {
  const z = clamp(Math.min(W * 0.86 / (r.w * BAZA), H * 0.86 / (r.h * BAZA)), 1, maxZoom);
  const k = BAZA * z;
  return { x: clamp(W / 2 - (r.x + r.w / 2) * k, W - PW * k, 0), y: clamp(H / 2 - (r.y + r.h / 2) * k, H - PH * k, 0), k };
}
const punkt = (cam, o, px, py) => ({ x: OX + W / 2 + (cam.x + px * cam.k - W / 2) * o.s + o.dx, y: OY + H / 2 + (cam.y + py * cam.k - H / 2) * o.s + o.dy });
const naEkran = (cam, o, r) => ({ ...punkt(cam, o, r.x, r.y), w: r.w * cam.k * o.s, h: r.h * cam.k * o.s });

// ——— Lektor: najpierw synteza, bo długość zdania wyznacza długość kroku ———
const HZ = 48000;
const glosy = kroki.map((_, i) => {
  if (!GLOS) return new Float32Array(0);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', join(HERE, GLOS, `${String(i).padStart(2, '0')}.wav`), '-ac', '1', '-ar', String(HZ), '-f', 'f32le', '-'], { maxBuffer: 1 << 26 });
  const x = new Float32Array(new Uint8Array(r.stdout).buffer);
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < 0.012) a++;
  while (b > a && Math.abs(x[b]) < 0.012) b--;
  return x.slice(Math.max(0, a - 0.02 * HZ), Math.min(x.length, b + 0.1 * HZ));
});
/** Słowa napisu; *...* = plakietka (całość jako jeden kafelek). */
const slowa = (t) => [...t.matchAll(/\*([^*]+)\*([^\s*]*)|([^\s*]+)/g)].flatMap((m) => m[1] ? [{ t: m[1], z: true }, ...(m[2] ? [{ t: m[2], klej: true }] : [])] : [{ t: m[3] }]);
/** Napis wchodzi jako całość: słowa tuż po sobie (45 ms), żeby dało się go przeczytać od razu. */
const rytm = (lista, od) => lista.map((w, i) => ({ ...w, kiedy: od + i * 0.045 }));
const wejscieSlowa = (w, t) => { const p = ease((t - w.kiedy) / 0.24); return { t: w.t, z: w.z, klej: w.klej, o: p, s: (S.wejscie ?? 0.9) + (1 - (S.wejscie ?? 0.9)) * p }; };

// ——— Nagrywanie ———
mkdirSync(join(WY, 'shots'), { recursive: true });
const tmpWideo = join(WY, WYNIK + '.obraz.mp4');
const ff = podglad ? null : spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
  '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-tune', 'animation',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tmpWideo], { stdio: ['pipe', 'inherit', 'inherit'] });
const cdp = await page.createCDPSession();
const dzwieki = [];
const czasy = [];
let klatka = 0;
let cam = { ...PELNY };
let scroll = 0;
let przewijak = null;                                       // co przewijamy: null = strona, inaczej selektor (okno na telefonie)
const kursor = { x: 760, y: 420, o: 0, s: 1 };          // x, y w pikselach panelu
let napis = [];
let numer = { t: '', od: 0 };
let okno = { dx: 0, dy: CH + 70, s: 1 };
let kolo = null;
const mowa = [];
const sek = () => klatka / FPS;
const przewin = (y) => panel.evaluate((s, y) => { if (s) document.querySelector(s).scrollTop = y; else window.scrollTo(0, y); }, przewijak, y);
const wez = () => panel.evaluate((s) => Math.round(s ? document.querySelector(s).scrollTop : window.scrollY), przewijak);
const dzwiek = (typ, t = sek()) => dzwieki.push({ typ, t });
const t0 = Date.now();

for (const [nr, k] of kroki.entries()) {
  const od = klatka;
  const lokalnie = () => (klatka - od) / FPS;
  const glos = glosy[nr], dlGlosu = glos.length / HZ;
  const startGlosu = sek() + (nr === 1 ? 0.6 : nr === 0 ? 0.1 : 0.12);   // krok 1: najpierw wjeżdża okno, napis nie może na nim leżeć
  if (GLOS) mowa.push({ t: startGlosu, probki: glos });
  if (k.napis !== undefined) { napis = rytm(slowa(k.napis), startGlosu); if (k.numer) dzwiek('pop', startGlosu); }
  if (k.numer !== undefined) numer = { t: k.numer, od: sek() };
  const tytul = k.tytul ? k.tytul.split('\n').map((w) => rytm(slowa(w), 0)) : null;
  if (tytul) tytul.forEach((w, i) => w.forEach((x, j) => { x.kiedy = 0.1 + i * BIT + j * 0.06; }));     // druga linia na drugie uderzenie
  // okno panelu: przy zbliżeniu rośnie i lekko się przesuwa, potem wolno „oddycha”
  const oknoOd = { ...okno };
  const blisko = Array.isArray(k.kadr);
  if (k.dzwonek) dzwiek('dzwonek', sek() + 0.25);

  // Cel kamery i przewijania: przewijamy na próbę, mierzymy, wracamy.
  przewijak = k.przewinW ?? null;
  scroll = await wez();
  const scrollOd = scroll, scrollDo = k.przewin ?? scroll;
  const camOd = { ...cam };
  let camDo = camOd;
  if (k.kadr === 'calosc') camDo = { ...PELNY };
  else if (k.kadr) {
    await przewin(scrollDo);
    const r = await miara(k.kadr);
    if (!r) console.log(await panel.evaluate(() => document.querySelector('.pn-main').innerText.slice(0, 600)), bledy);
    if (!r) throw new Error(`krok ${nr}: nie ma elementu do kadru ${JSON.stringify(k.kadr)}`);
    await przewin(scrollOd);
    camDo = kadrDo(r, k.maxZoom);
  }
  const ruch = Math.abs(camDo.k - camOd.k) > 0.05 || Math.hypot(camDo.x - camOd.x, camDo.y - camOd.y) > 60 || Math.abs(scrollDo - scrollOd) > 60;
  if ((ruch && !k.tytul) || nr === 1) dzwiek('whoosh', sek() + 0.02);
  const oknoDo = k.wyjazd ? { dx: 0, dy: -CH - 70, s: 1 } : k.tytul ? { ...okno } : k.kadr === undefined ? { ...okno } : blisko ? S.pelny ? { dx: 0, dy: 0, s: 1 } : { dx: nr % 2 ? 9 : -9, dy: 2, s: 1.028 } : { dx: 0, dy: 0, s: 1 };

  const kursorOd = { x: kursor.x, y: kursor.y };
  const KLIK = S.klik ?? 1.2, RUCH_OD = KLIK - 0.65, RUCH_DO = KLIK - 0.08, PISZ_OD = KLIK + 0.3, ZNAK = 0.075;     // najpierw napis i kamera, potem kursor; klik na uderzenie
  const akcja = k.pisz ? PISZ_OD + k.pisz.length * ZNAK + 0.7 : k.potem ? KLIK + 1.7 : k.klik ? KLIK + 0.9 : 0;
  const znaki = (k.napis ?? k.tytul).length;
  const czytanie = startGlosu - sek() + (GLOS ? dlGlosu + 0.3 : (S.czytanie?.[0] ?? 0.9) + znaki * (S.czytanie?.[1] ?? 0.055));
  const n = Math.round(Math.ceil((Math.max(czytanie, akcja, k.tytul ? 4 * BIT : 0, k.min ?? 0) - 0.05) / BIT) * BIT * FPS) + (nr === kroki.length - 1 ? 36 : 0);
  let drugi = null;
  let kliknieto = false, napisano = 0;

  for (let i = 0; i < n; i++, klatka++) {
    const t = lokalnie();
    const p = (S.ciecie ? ease : miekko)((t - 0.15) / (S.kamera ?? 0.9));
    cam = { x: mix(camOd.x, camDo.x, p), y: mix(camOd.y, camDo.y, p), k: mix(camOd.k, camDo.k, p) };
    if (k.potem && kliknieto) {
      drugi ??= { od: t + 0.15, z: { ...cam }, do: kadrDo(await miara(k.potem), k.maxZoom) };
      const q = miekko((t - drugi.od) / 0.75);
      cam = { x: mix(drugi.z.x, drugi.do.x, q), y: mix(drugi.z.y, drugi.do.y, q), k: mix(drugi.z.k, drugi.do.k, q) };
    }
    const nowyScroll = Math.round(mix(scrollOd, scrollDo, p));
    if (nowyScroll !== scroll) { scroll = nowyScroll; await przewin(scroll); }

    if (k.ukryjKursor) kursor.o = Math.max(0, kursor.o - 0.12);
    const po = ease(t / (nr === 1 ? 0.75 : 0.8));
    okno = { dx: mix(oknoOd.dx, oknoDo.dx, po), dy: mix(oknoOd.dy, oknoDo.dy, po), s: mix(oknoOd.s, oknoDo.s, po) + (k.tytul || S.pelny ? 0 : 0.006 * Math.sin(Math.PI * i / n)) };
    let ramka = null;
    if (k.cel) {
      const r = await miara([k.cel]);
      if (r && !k.bezKursora && !k.ukryjKursor) {
        const q = miekko((t - RUCH_OD) / (RUCH_DO - RUCH_OD));
        const dx = r.x + r.w * (r.w > 120 ? 0.62 : 0.66), dy = r.y + r.h * 0.66;
        kursor.x = mix(kursorOd.x, dx, q);
        kursor.y = mix(kursorOd.y, dy, q) - Math.sin(Math.PI * q) * 14;
        kursor.o = Math.min(1, kursor.o + 0.12);
      }
      if (r) {
        const e = naEkran(cam, okno, r), m = 14;
        const widac = ease((t - (KLIK - 0.45)) / 0.25) * (k.klik ? 1 - ease((t - KLIK - 0.05) / 0.25) : 1);
        if (widac > 0) ramka = { x: e.x - m, y: e.y - m, w: e.w + 2 * m, h: e.h + 2 * m, o: widac };
      } else if (t > 0.9 && !kliknieto) throw new Error(`krok ${nr}: nie ma celu ${JSON.stringify(k.cel)}`);
    }
    const ekr = punkt(cam, okno, kursor.x, kursor.y);
    // prawdziwa mysz jedzie za narysowaną (podświetlenia po najechaniu)
    if (kursor.o > 0 && !k.tytul) await page.mouse.move(ekr.x, ekr.y);

    if (k.klik && !kliknieto && t >= KLIK) {
      const trafiony = await panel.evaluate((c, x, y) => {
        const el = [...document.querySelectorAll(c.s)].find((e) => !c.t || e.textContent.includes(c.t));
        const cel = c.w ? el?.querySelector(c.w) : el;
        const pod = document.elementFromPoint(x, y);
        return Boolean(cel && pod && (cel === pod || cel.contains(pod)));
      }, k.cel, kursor.x, kursor.y);
      if (!trafiony) throw new Error(`krok ${nr}: kursor nie trafia w cel ${JSON.stringify(k.cel)}`);
      await page.mouse.down(); await page.mouse.up();
      kliknieto = true;
      kolo = { od: sek(), x: kursor.x, y: kursor.y };
      dzwiek('klik');
      if (k.zaznacz) { await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); }
    }
    if (k.pisz && napisano < k.pisz.length && t >= PISZ_OD + napisano * ZNAK) {
      await page.keyboard.type(k.pisz[napisano++]);
      dzwiek('klawisz');
    }

    await panel.evaluate((d) => window.__krok(d), DT);
    if (podglad && kliknieto) await spij(15);              // w podglądzie klatki lecą za szybko, żeby panel zdążył zapisać

    const klikWiek = kolo ? sek() - kolo.od : 9;
    const fala = (opoznienie) => {
      const p = (klikWiek - opoznienie) / 0.55;
      return p > 0 && p < 1 ? { ...punkt(cam, okno, kolo.x, kolo.y), s: 0.2 + 0.9 * ease(p), o: 1 - p * p } : null;
    };
    const stan = {
      cam, okno, ramka,
      kursor: { x: ekr.x, y: ekr.y, o: kursor.o, s: klikWiek < 0.25 ? 1 - 0.18 * Math.sin(Math.PI * klikWiek / 0.25) : 1 },
      fale: [fala(0), fala(0.14)],
      napis: { slowa: napis.map((w) => { const x = wejscieSlowa(w, sek()); x.o *= podglad || nr === kroki.length - 1 ? 1 : 1 - ease((i - (n - 5)) / 4); return x; }) },
      numer: { t: numer.t, o: numer.t ? ease((sek() - numer.od - 0.15) / 0.25) : 0 },
      tytul: tytul ? { wiersze: tytul.map((w) => w.map((x) => wejscieSlowa(x, t))), o: 1, dy: 0 }
        : nr === 1 && t < 0.45 ? { wiersze: kroki[0].tytul.split('\n').map((w) => slowa(w).map((x) => ({ t: x.t, z: x.z, o: 1, s: 1 }))), o: 1 - ease(t / 0.35), dy: -0.39 * CH * ease(t / 0.45) } : null,
    };
    await page.evaluate((s) => window.rysuj(s), stan);
    if (ff) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      if (!ff.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
    }
  }
  if (k.klik && !kliknieto) throw new Error(`krok ${nr}: kliknięcie nie nastąpiło (za krótki czas)`);
  if (podglad) await page.screenshot({ path: join(WY, 'shots', `${STYL}-${String(nr).padStart(2, '0')}.png`) });
  czasy.push({ nr, od: od / FPS, do: klatka / FPS, napis: k.napis ?? k.tytul ?? '' });
}

await browser.close();
srv.close();
for (const c of czasy) console.log(`${c.od.toFixed(1).padStart(5)}-${c.do.toFixed(1).padStart(5)}  ${c.napis.replace('\n', ' ')}`);
if (bledy.length) console.log('BŁĘDY STRONY:', bledy);
const dlugosc = klatka / FPS;
console.log(`klatek: ${klatka}, długość: ${dlugosc.toFixed(1)} s`);
if (!ff) process.exit(0);

ff.stdin.end();
if (await new Promise((r) => ff.on('close', r))) throw new Error('ffmpeg: błąd kodowania obrazu');

// ——— Dźwięk: syntetyzowany tutaj, bez plików z zewnątrz ———
const tor = new Float32Array(Math.ceil(dlugosc * HZ));
let ziarno = 1;
const szum = () => ((ziarno = (ziarno * 16807) % 2147483647) / 1073741823.5) - 1;
const sin = (f, t) => Math.sin(2 * Math.PI * f * t);
function probka(czas, f) {
  const s = new Float32Array(Math.round(czas * HZ));
  for (let i = 0; i < s.length; i++) s[i] = f(i / HZ, i / s.length);
  const max = s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return s.map((v) => v / max);
}
let lp = 0;
const BRZMIENIA = {   // [próbka, głośność jako ułamek pełnej skali]; 0,25 = -12 dBFS
  klik: [probka(0.05, (t) => (sin(1900, t) * 0.6 + szum() * 0.4) * Math.exp(-t * 140)), 0.22],
  klawisz: [probka(0.03, (t) => (sin(1200, t) * 0.4 + szum() * 0.6) * Math.exp(-t * 220)), 0.07],
  whoosh: [probka(0.55, (t, p) => { lp += (szum() - lp) * (0.015 + 0.09 * Math.sin(Math.PI * p)); return lp * Math.sin(Math.PI * p) ** 2; }), 0.09],
  pop: [probka(0.11, (t) => sin(420 + 2600 * t, t) * Math.min(1, t * 400) * Math.exp(-t * 45)), 0.11],
  dzwonek: [probka(1.3, (t) => (sin(1318.5, t) + 0.5 * sin(2637, t) * Math.exp(-t * 3) + (t > 0.13 ? 0.9 * sin(1760, t - 0.13) : 0)) * Math.min(1, t * 300) * Math.exp(-t * 3.6)), 0.24],
};
for (const { typ, t } of dzwieki) {
  const [s, g] = BRZMIENIA[typ];
  const i0 = Math.round(t * HZ);
  for (let i = 0; i < s.length && i0 + i < tor.length; i++) tor[i0 + i] += s[i] * g;
}
function zapisz(nazwa, dane) {
  const wav = Buffer.alloc(44 + dane.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + dane.length * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(HZ, 24); wav.writeUInt32LE(HZ * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(dane.length * 2, 40);
  dane.forEach((v, i) => wav.writeInt16LE(Math.round(clamp(v, -1, 1) * 32767), 44 + i * 2));
  writeFileSync(join(WY, nazwa), wav);
  return join(WY, nazwa);
}
/** Głośność zintegrowana (LUFS) według ffmpeg. */
const lufs = (plik) => +spawnSync('ffmpeg', ['-hide_banner', '-i', plik, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/I:\s+(-?[\d.]+) LUFS/g).pop().match(/-?[\d.]+/)[0];

// ——— Muzyka: własna, liczona tutaj (bez cudzych praw) ———
// Elektryczne pianino, bas, miękka stopa i szelest. Takt = 2,4 s. Perkusja wchodzi razem z oknem panelu i cichnie na końcu.
const muzyka = new Float32Array(tor.length);
const nuta = (m) => 440 * 2 ** ((m - 69) / 12);
const dodaj = (t0, czas, f) => { const i0 = Math.round(t0 * HZ); for (let i = 0; i < czas * HZ && i0 + i < muzyka.length; i++) if (i0 + i >= 0) muzyka[i0 + i] += f(i / HZ); };
const pianino = (t0, m, g, czas = 2.6) => { const f = nuta(m); dodaj(t0, czas, (t) => g * Math.min(1, t * 120) * Math.exp(-t * 1.5) * Math.min(1, (czas - t) * 8) * Math.sin(2 * Math.PI * f * t + 1.1 * Math.exp(-t * 5) * sin(f * 2, t) + 0.15 * Math.exp(-t * 14) * sin(f * 7, t)) * (1 + 0.06 * sin(4.6, t))); };
const M = S.muzyka, AKORDY = M.akordy;
const TAKT = 4 * BIT, taktow = Math.ceil(dlugosc / TAKT);
const wejscie = czasy[1].od, wyjscie = kroki.at(-1).tytul ? czasy.at(-1).od : Infinity;
const plama = (t0, m, g, czas) => { const f = nuta(m); dodaj(t0, czas, (t) => g * Math.min(1, t / 0.9) * Math.min(1, (czas - t) / 0.9) * (sin(f, t) + 0.5 * sin(f * 1.004, t) + 0.18 * sin(f * 2, t))); };
const stab = (t0, m, g) => { const f = nuta(m); dodaj(t0, 0.32, (t) => g * Math.min(1, t * 200) * Math.exp(-t * 13) * (sin(f, t) + 0.4 * sin(2 * f, t) + 0.25 * sin(3 * f, t))); };
const klask = (t0, g) => { let hp = 0; dodaj(t0, 0.16, (x) => { const s0 = szum(); const y = s0 - hp * 0.7; hp = s0; return g * Math.exp(-x * 30) * y; }); };
for (let b = 0; b < taktow; b++) {
  const t = b * TAKT, [bas, gora] = AKORDY[b % AKORDY.length], koniec = b >= taktow - 1;
  if (M.plama) gora.forEach((m) => plama(t, m - 12, M.plama, Math.min(TAKT + 0.9, dlugosc - t)));
  if (M.pianino) gora.forEach((m, i) => pianino(t + i * 0.018, m, M.pianino));
  if (koniec) continue;
  for (const [u, i, g] of M.melodia ?? []) if ((b + i) % 3 !== 2) pianino(t + u * BIT, gora[(i + b) % gora.length] + 12, g, 1.8);
  if (t < wejscie - 0.05) continue;
  const pelno = t < wyjscie - 0.05;
  for (const u of M.stab ?? []) gora.forEach((m) => stab(t + u * BIT, m, 0.045));
  for (const [u, g] of M.bas ?? []) dodaj(t + u * BIT, 0.5, (x) => g * Math.min(1, x * 90) * Math.exp(-x * 4) * (sin(nuta(bas - 12), x) + 0.35 * sin(nuta(bas), x)));
  if (!pelno) continue;
  for (const u of M.stopa ?? []) dodaj(t + u * BIT, 0.3, (x) => (M.moc ?? 0.26) * Math.exp(-x * 14) * Math.sin(2 * Math.PI * (47 * x + 3.6 * (1 - Math.exp(-x * 34)))));
  for (const u of M.klask ?? []) klask(t + u * BIT, 0.05);
  for (const [u, g] of M.hat ?? []) { let hp = 0; dodaj(t + u * BIT, 0.07, (x) => { const s0 = szum(); const y = s0 - hp; hp = s0; return g * Math.exp(-x * 60) * y; }); }
}
for (let i = 0; i < muzyka.length; i++) muzyka[i] *= Math.min(1, i / HZ / 0.02) * Math.min(1, (muzyka.length - i) / HZ / 1.6);
{ let y = 0; for (let i = 0; i < muzyka.length; i++) { y += (muzyka[i] - y) * (M.jasnosc ?? 0.42); muzyka[i] = y; } }      // lekko przytłumiona, żeby nie konkurowała z treścią
const wzmM = 10 ** (((GLOS ? -27 : -21) - lufs(zapisz(WYNIK + '.muzyka.wav', muzyka))) / 20);

const lektor = new Float32Array(tor.length);
for (const { t, probki } of mowa) {
  const i0 = Math.round(t * HZ);
  for (let i = 0; i < probki.length && i0 + i < lektor.length; i++) lektor[i0 + i] += probki[i];
}
const wzm = GLOS ? 10 ** ((-16 - lufs(zapisz(WYNIK + '.lektor.wav', lektor))) / 20) : 0;
let sciszenie = 1;                                            // muzyka i efekty ustępują lektorowi
const calosc = tor.map((v, i) => {
  const mowi = mowa.some((m) => i / HZ > m.t - 0.08 && i / HZ < m.t + m.probki.length / HZ);
  sciszenie += ((mowi ? 0.5 : 1) - sciszenie) / (0.06 * HZ);
  return (v * 0.7 + muzyka[i] * wzmM) * sciszenie + lektor[i] * wzm;
});
const audio = zapisz(WYNIK + '.wav', calosc);
const mux = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', tmpWideo, '-i', audio, '-af', 'alimiter=limit=0.8:level=false:attack=3:release=60', '-c:v', 'copy', '-c:a', 'aac', '-ar', String(HZ), '-b:a', '192k', '-shortest', '-movflags', '+faststart', join(WY, WYNIK)], { stdio: 'inherit' });
if (mux.status) throw new Error('ffmpeg: błąd łączenia z dźwiękiem');
rmSync(tmpWideo);
console.log(`gotowe: ${WYNIK}, ${lufs(join(WY, WYNIK))} LUFS (render ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
