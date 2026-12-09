#!/usr/bin/env node
// Przygotowanie zdjęć klienta do wstawienia na stronę: obrót wg EXIF, usunięcie metadanych (GPS),
// zmniejszenie, opcjonalny kadr, WebP, opcjonalnie srcset. Oryginały nie są ruszane.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const POMOC = `Użycie: node scripts/zdjecia.mjs <plik-lub-folder> [opcje]

  --out <folder>     gdzie zapisać wynik (domyślnie podfolder web/ obok zdjęć)
  --max <px>         dłuższy bok w px (domyślnie 1600, mniejszych nie powiększa)
  --quality <1-100>  jakość WebP (domyślnie 78)
  --crop <proporcja> kadr: 4:3, 1:1, 3:4, 16:9 (kadruje na twarz/obiekt)
  --srcset           dodatkowo wersja 800 px i gotowy fragment <img srcset>

Wejście: jpg, jpeg, png, webp (HEIC tylko jeśli sharp ma wsparcie, zwykle nie).`;

const WEJSCIE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
const LIMIT_KB = 300;
const MIN_KROTSZY_BOK = 800;
const SZEROKOSC_MALA = 800;

function fail(msg) { console.error(`Błąd: ${msg}`); process.exit(1); }

// --- argumenty ---
const args = process.argv.slice(2);
if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(POMOC); process.exit(args.length ? 0 : 1); }
const opt = { max: 1600, quality: 78, crop: null, srcset: false, out: null };
let wejscie = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const wartosc = () => { if (i + 1 >= args.length) fail(`brak wartości po ${a}`); return args[++i]; };
  if (a === '--out') opt.out = wartosc();
  else if (a === '--max') opt.max = Number(wartosc());
  else if (a === '--quality') opt.quality = Number(wartosc());
  else if (a === '--crop') opt.crop = wartosc();
  else if (a === '--srcset') opt.srcset = true;
  else if (a.startsWith('--')) fail(`nieznana opcja ${a}\n\n${POMOC}`);
  else if (!wejscie) wejscie = a;
  else fail(`podano więcej niż jedną ścieżkę wejściową (${a})`);
}
if (!wejscie) fail('podaj plik albo folder ze zdjęciami');
if (!Number.isFinite(opt.max) || opt.max < 100) fail('--max musi być liczbą co najmniej 100');
if (!Number.isFinite(opt.quality) || opt.quality < 1 || opt.quality > 100) fail('--quality musi być liczbą 1-100');
let ratio = null;
if (opt.crop) {
  const m = /^(\d+):(\d+)$/.exec(opt.crop);
  if (!m || !Number(m[1]) || !Number(m[2])) fail('--crop ma format SZER:WYS, np. 4:3, 1:1, 3:4, 16:9');
  ratio = Number(m[1]) / Number(m[2]);
}

// --- pliki ---
if (!fs.existsSync(wejscie)) fail(`nie ma takiego pliku ani folderu: ${wejscie}`);
const stat = fs.statSync(wejscie);
let pliki, folderWej;
if (stat.isDirectory()) {
  folderWej = path.resolve(wejscie);
  pliki = fs.readdirSync(folderWej)
    .filter((n) => !n.startsWith('.') && WEJSCIE.has(path.extname(n).toLowerCase()))
    .sort()
    .map((n) => path.join(folderWej, n))
    .filter((p) => fs.statSync(p).isFile());
} else {
  folderWej = path.dirname(path.resolve(wejscie));
  pliki = [path.resolve(wejscie)];
}
if (!pliki.length) fail('w tym miejscu nie ma zdjęć (jpg, png, webp)');
const out = path.resolve(opt.out ?? path.join(folderWej, 'web'));
fs.mkdirSync(out, { recursive: true });
// Zabezpieczenie: wynik nigdy nie ląduje w folderze z oryginałami pod tą samą nazwą.
const outTenSam = out === folderWej;

const POLSKIE = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
function nazwa(plik) {
  const baza = path.basename(plik, path.extname(plik)).toLowerCase();
  const s = baza.replace(/[ąćęłńóśźż]/g, (c) => POLSKIE[c])
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return s || 'zdjecie';
}
const zajete = new Set();
function unikalna(plik) {
  let n = nazwa(plik), k = 2;
  const baza = n;
  while (zajete.has(n)) n = `${baza}-${k++}`;
  zajete.add(n);
  return n;
}

const kb = (b) => Math.round(b / 1024);
const wiersze = [], ostrzezenia = [], bledy = [], fragmenty = [];
let sumaPrzed = 0, sumaPo = 0;

async function zapisz(plik, szer, wys, cel) {
  let p = sharp(plik).rotate(); // obrót wg EXIF; metadane (EXIF/GPS/ICC) nie są przenoszone
  p = ratio
    ? p.resize(szer, wys, { fit: 'cover', position: sharp.strategy.attention })
    : p.resize(szer, wys, { fit: 'inside', withoutEnlargement: true });
  const info = await p.webp({ quality: opt.quality }).toFile(cel);
  return info;
}

for (const plik of pliki) {
  const wzgl = path.basename(plik);
  try {
    const meta = await sharp(plik).metadata();
    const swap = meta.orientation >= 5;
    const w0 = swap ? meta.height : meta.width;
    const h0 = swap ? meta.width : meta.height;
    const wagaPrzed = fs.statSync(plik).size;

    // rozmiar docelowy
    let W, H;
    if (ratio) {
      let cw = w0, ch = Math.round(w0 / ratio);
      if (ch > h0) { ch = h0; cw = Math.round(h0 * ratio); }
      const skala = Math.min(1, opt.max / Math.max(cw, ch));
      W = Math.max(1, Math.round(cw * skala));
      H = Math.max(1, Math.round(ch * skala));
    } else {
      const skala = Math.min(1, opt.max / Math.max(w0, h0));
      W = Math.max(1, Math.round(w0 * skala));
      H = Math.max(1, Math.round(h0 * skala));
    }

    const baza = unikalna(plik);
    const cel = path.join(out, `${baza}.webp`);
    if (outTenSam && path.resolve(plik) === cel) throw new Error('wynik nadpisałby oryginał, użyj --out');
    const glowna = await zapisz(plik, W, H, cel);
    let wagaPo = glowna.size;
    const dodatkowe = [];

    if (opt.srcset && W > SZEROKOSC_MALA) {
      const Hm = Math.max(1, Math.round((SZEROKOSC_MALA * H) / W));
      const celM = path.join(out, `${baza}-${SZEROKOSC_MALA}.webp`);
      const m = await zapisz(plik, SZEROKOSC_MALA, Hm, celM);
      dodatkowe.push(`${baza}-${SZEROKOSC_MALA}.webp (${SZEROKOSC_MALA}x${Hm}, ${kb(m.size)} KB)`);
    }

    sumaPrzed += wagaPrzed;
    sumaPo += wagaPo;
    wiersze.push([`${baza}.webp`, `${w0}x${h0} -> ${glowna.width}x${glowna.height}`, `${kb(wagaPrzed)} -> ${kb(wagaPo)}`]);
    if (kb(wagaPo) > LIMIT_KB) ostrzezenia.push(`${baza}.webp ma ${kb(wagaPo)} KB (limit ${LIMIT_KB} KB). Zmniejsz --max albo --quality.`);
    if (Math.min(w0, h0) < MIN_KROTSZY_BOK) ostrzezenia.push(`${wzgl}: za małe na hero (krótszy bok ${Math.min(w0, h0)} px, potrzeba co najmniej ${MIN_KROTSZY_BOK} px).`);
    for (const d of dodatkowe) wiersze.push([`  + ${d.split(' ')[0]}`, '', '']);

    if (opt.srcset) {
      const rel = path.relative(process.cwd(), out);
      const pre = rel.startsWith('..') ? out : rel || '.'; // ścieżkę w src dostosuj do struktury strony
      const maly = W > SZEROKOSC_MALA;
      const set = maly ? `${baza}-${SZEROKOSC_MALA}.webp ${SZEROKOSC_MALA}w, ${baza}.webp ${W}w` : `${baza}.webp ${W}w`;
      fragmenty.push(`<!-- ${wzgl} (pliki w: ${pre}) -->\n<img src="${baza}.webp" srcset="${set}" sizes="(min-width: 960px) ${Math.min(W, 960)}px, 100vw" width="${W}" height="${H}" loading="lazy" decoding="async" alt="">`);
    }
  } catch (e) {
    let powod = e.message;
    if (/heif|heic|bitstream|compression format/i.test(powod) && /\.hei[cf]$/i.test(plik)) powod = 'HEIC nie jest obsługiwany przez tę wersję sharp. Zapisz zdjęcie jako JPG (np. eksport z Podglądu na Macu).';
    bledy.push(`${wzgl}: ${powod}`);
  }
}

// --- tabela ---
if (wiersze.length) {
  const naglowek = ['plik', 'wymiary (przed -> po)', 'waga KB (przed -> po)'];
  const szer = naglowek.map((n, i) => Math.max(n.length, ...wiersze.map((w) => w[i].length)));
  const linia = (w) => w.map((c, i) => c.padEnd(szer[i])).join('  ');
  console.log('\n' + linia(naglowek));
  console.log(szer.map((s) => '-'.repeat(s)).join('  '));
  wiersze.forEach((w) => console.log(linia(w)));
  const oszcz = sumaPrzed ? Math.round((1 - sumaPo / sumaPrzed) * 100) : 0;
  console.log(`\nRazem: ${kb(sumaPrzed)} KB -> ${kb(sumaPo)} KB (oszczędność ${kb(sumaPrzed - sumaPo)} KB, ${oszcz}%)`);
  console.log(`Wynik zapisano w: ${out}`);
}
if (fragmenty.length) console.log('\nGotowe fragmenty HTML (uzupełnij alt po polsku, usuń lazy dla zdjęcia na pierwszym ekranie):\n\n' + fragmenty.join('\n\n'));
if (ostrzezenia.length) console.log('\nUwaga:\n' + ostrzezenia.map((o) => `  ! ${o}`).join('\n'));
if (bledy.length) { console.log('\nNie udało się przetworzyć:\n' + bledy.map((b) => `  x ${b}`).join('\n')); process.exitCode = 1; }
