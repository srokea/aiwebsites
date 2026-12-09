#!/usr/bin/env node
/**
 * Kanoniczny skrypt zrzutów ekranu stron klientów (mobile-first: zawsze
 * robi wersję mobilną I desktopową). Zastępuje ad-hocowe shot.js.
 *
 * Użycie:
 *   node scripts/screenshot.mjs clients/studio-fryzur-lidia [plik.html] [opcje]
 *
 * Opcje:
 *   --out DIR      katalog wyjściowy (domyślnie screenshots/<klient>/)
 *   --viewport     dodatkowo zrzuty samego viewportu (hero) zamiast tylko full-page
 *   --wide         dodatkowo zrzut 2560x1440 (kontrola kadrów hero na szerokim monitorze)
 *   --no-build     nie uruchamiaj build.sh (zrzut surowego folderu klienta)
 *
 * Jeśli w folderze klienta jest build.sh, skrypt najpierw go uruchamia i robi zrzuty
 * zbudowanego dist/ (tak jak strona wygląda po publikacji). Bez tego strony, które
 * dociągają wspólny kod przy budowie (RSaaS/DSaaS), wyglądają na zepsute.
 *
 * Sam uruchamia lokalny serwer statyczny (relatywne ścieżki photos/ działają),
 * po zakończeniu go zamyka. Nazwy plików: <strona>-mobile.png, <strona>-desktop.png.
 */

import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFileSync, statSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, extname, basename, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

function findChrome() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates = process.platform === 'win32'
    ? [
        `${process.env['ProgramFiles']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['LOCALAPPDATA']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['ProgramFiles']}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
      ]
    : process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
    : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) {
    console.error('Nie znaleziono przeglądarki. Ustaw zmienną PUPPETEER_EXECUTABLE_PATH na ścieżkę do Chrome/Edge.');
    process.exit(1);
  }
  return found;
}
const CHROME = findChrome();
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
};
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2 },
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
];
// --wide: dodatkowy zrzut na szerokim monitorze. Kadry hero trzeba sprawdzać także tutaj,
// nie tylko na 1440 px (powtarzalny błąd: hero ucięte po bokach na dużym ekranie).
const WIDE_VIEWPORT = { name: 'wide', width: 2560, height: 1440, deviceScaleFactor: 1 };

const args = process.argv.slice(2);
// wartość po --out to katalog wyjściowy, nie kolejna strona do zrzutu
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
const dir = positional[0];
if (!dir) {
  console.error('Podaj katalog klienta, np.: node scripts/screenshot.mjs clients/studio-fryzur-lidia');
  process.exit(1);
}
const clientDir = resolve(dir);
const flag = (n) => args.includes(`--${n}`);
let root = clientDir;
if (existsSync(join(clientDir, 'build.sh')) && !flag('no-build')) {
  console.error('build.sh → buduję dist/ …');
  execFileSync('sh', [join(clientDir, 'build.sh')], { stdio: ['ignore', 'ignore', 'inherit'] });
  root = join(clientDir, 'dist');
}
const pages = positional.length > 1
  ? positional.slice(1)
  : readdirSync(root).filter((f) => f.endsWith('.html'));
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i !== -1 && args[i + 1] ? args[i + 1] : d; };
const outDir = resolve(opt('out', join('screenshots', basename(clientDir))));
mkdirSync(outDir, { recursive: true });

const server = createServer((req, res) => {
  try {
    const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!path.startsWith(root) || !statSync(path).isFile()) throw new Error('404');
    res.writeHead(200, { 'Content-Type': MIME[extname(path).toLowerCase()] || 'application/octet-stream' });
    res.end(readFileSync(path));
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
});

const viewports = flag('wide') ? [...VIEWPORTS, WIDE_VIEWPORT] : VIEWPORTS;

for (const file of pages) {
  const name = basename(file, '.html');
  for (const vp of viewports) {
    const page = await browser.newPage();
    await page.setViewport(vp);
    await page.goto(`http://localhost:${port}/${file}`, { waitUntil: 'networkidle0', timeout: 60000 });
    // przescrolluj stronę, żeby lazy-loading i animacje scroll-reveal zdążyły zadziałać
    // (scroll-behavior: smooth wyłączony, inaczej pętla nie nadąża dojechać do dołu)
    await page.evaluate(async () => {
      document.documentElement.style.scrollBehavior = 'auto';
      for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 180));
      }
      window.scrollTo(0, document.body.scrollHeight);
      await new Promise((r) => setTimeout(r, 300));
      window.scrollTo(0, 0);
    });
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 900));
    await page.screenshot({ path: join(outDir, `${name}-${vp.name}.png`), fullPage: true });
    if (flag('viewport')) {
      await page.screenshot({ path: join(outDir, `${name}-${vp.name}-viewport.png`) });
    }
    await page.close();
    console.error(`✓ ${name}-${vp.name}.png`);
  }
}

await browser.close();
server.close();
console.error(`Zapisano do: ${outDir}`);
