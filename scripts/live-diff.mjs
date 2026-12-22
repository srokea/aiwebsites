#!/usr/bin/env node
/**
 * Porównanie stron na żywo z repo: czy ktoś nie wdrożył czegoś, czego nie ma w gicie
 * (wtedy następny deploy z repo cofnąłby klientowi zmiany), i co w repo czeka na wdrożenie.
 *
 * Użycie:
 *   node scripts/live-diff.mjs             wszyscy klienci z domeną
 *   node scripts/live-diff.mjs colibra     tylko foldery, których nazwa zawiera „colibra”
 *   node scripts/live-diff.mjs --save DIR  dodatkowo zapisuje różniące się pliki z sieci do DIR
 *
 * Tylko odczyt (GET do publicznych adresów). Porównuje pliki śledzone przez gita, w wersji z dysku.
 *
 * Każdą różnicę szuka w historii gita:
 *   POZA GITEM  takiej wersji pliku nigdy nie było w repo. Ktoś zmienił stronę obok repo, trzeba ją
 *               ściągnąć (--save), zanim ktokolwiek zrobi deploy.
 *   CZEKA       na żywo jest starsza wersja z repo, czyli zmiana czeka na wdrożenie. Nic nie zginie.
 * Kod wyjścia 1 tylko przy POZA GITEM albo gdy strony nie dało się sprawdzić. Potrzebna pełna
 * historia gita (w GitHub Actions: fetch-depth: 0).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const args = process.argv.slice(2);
const saveAt = args.indexOf('--save');
const saveDir = saveAt >= 0 ? args.splice(saveAt, 2)[1] : null;
const filter = (args[0] || '').toLowerCase();

const TEXT = /\.(html|css|js|json|xml|txt|svg|webmanifest)$/i;
const BINARY = /\.(webp|jpe?g|png|avif|woff2?|ico|mp4)$/i;
// pliki, które z założenia nie trafiają na serwer
const SKIP = /(^|\/)(wrangler\.[^/]*|tailwind\.config\.js|_headers|_redirects|\.[^/]*|functions|worker|migrations|zrodla|_zrodla|brand|inspo|anty-inspo|warianty|dist)(\/|$)/;

const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=off', ...a], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter(Boolean);
const tracked = git('ls-files', 'clients').filter((f) => existsSync(f));

function findSites() {
  const sites = [];
  for (const cfg of tracked.filter((f) => f.endsWith('/wrangler.jsonc'))) {
    // same linie-komentarze, żeby nie ruszyć "https://..." w wartościach
    const json = readFileSync(cfg, 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    let routes = [];
    try { routes = JSON.parse(json).routes || []; } catch { console.error(`Nie umiem odczytać ${cfg}`); }
    const host = routes.map((r) => (r.pattern || r).replace(/\/\*$/, '')).find((h) => !h.startsWith('www.'));
    if (host) sites.push({ dir: dirname(cfg), url: `https://${host}` });
  }
  // strony na Cloudflare Pages: nazwa projektu = nazwa folderu klienta
  const extra = readFileSync('scripts/check-sites.extra.txt', 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.pages.dev'));
  for (const host of extra) {
    const name = host.replace('.pages.dev', '');
    const page = tracked.find((f) => f.includes(`/active/${name}/`) && /\/active\/[^/]+\/(public\/)?index\.html$/.test(f));
    if (page) sites.push({ dir: dirname(page), url: `https://${host}` });
  }
  return sites.filter((s) => s.dir.toLowerCase().includes(filter));
}

const norm = (b) => b.toString('utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').trimEnd();

const same = (f, repo, live) => !TEXT.test(f) ? repo.equals(live)
  // Cloudflare dokleja własny blok na początku robots.txt
  : basename(f) === 'robots.txt' ? norm(live).endsWith(norm(repo))
  : norm(repo) === norm(live);

// czy taka wersja pliku była kiedyś w repo (--follow, bo foldery klientów się przenosiły)
function inHistory(path, f, live) {
  const blobs = new Set(git('log', '--follow', '--raw', '--no-abbrev', '--format=', '--', path)
    .flatMap((l) => l.split(' ').slice(2, 4)).filter((h) => /^[0-9a-f]{40}$/.test(h) && !/^0+$/.test(h)));
  return [...blobs].some((h) => same(f, execFileSync('git', ['cat-file', 'blob', h], { maxBuffer: 1e8 }), live));
}

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'site-check/1.0' } });
      return { ok: res.ok, html: /text\/html/.test(res.headers.get('content-type') || ''), body: Buffer.from(await res.arrayBuffer()) };
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
}

async function compare({ dir, url }) {
  const files = tracked.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)).filter((f) => !SKIP.test(f) && (TEXT.test(f) || BINARY.test(f)));
  const out = { foreign: [], waiting: [], missing: [], failed: [] };
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < files.length) {
      const f = files[next++];
      const path = f.replace(/(^|\/)index\.html$/, '$1').split('/').map(encodeURIComponent).join('/');
      try {
        const live = await get(`${url}/${path}`);
        if (!live.ok || (live.html && !f.endsWith('.html'))) { out.missing.push(f); continue; }
        if (same(f, readFileSync(join(dir, f)), live.body)) continue;
        (inHistory(`${dir}/${f}`, f, live.body) ? out.waiting : out.foreign).push(f);
        if (saveDir) {
          const target = join(saveDir, dir, f);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, live.body);
        }
      } catch (e) {
        out.failed.push(`${f} (${e.cause?.code || e.name})`);
      }
    }
  }));
  return { dir, url, total: files.length, ...out };
}

const sites = findSites();
if (!sites.length) { console.error('Nie znalazłem żadnej strony. Uruchom z katalogu głównego repo.'); process.exit(2); }
const results = await Promise.all(sites.map(compare));
for (const r of results) {
  const state = r.foreign.length ? 'POZA GITEM' : r.failed.length ? 'NIE SPRAWDZONO' : r.waiting.length || r.missing.length ? 'CZEKA' : 'OK';
  console.log(`${state.padEnd(15)}${r.url}  (${r.dir}, plików: ${r.total})`);
  if (r.foreign.length) console.log(`    ! na żywo wersja, której nie ma w gicie: ${r.foreign.join(', ')}`);
  if (r.waiting.length) console.log(`    - na żywo starsza wersja z repo, czeka na wdrożenie: ${r.waiting.join(', ')}`);
  if (r.missing.length) console.log(`    - jest w repo, nie ma na żywo: ${r.missing.join(', ')}`);
  if (r.failed.length) console.log(`    - nie sprawdzono: ${r.failed.join(', ')}`);
}
process.exit(results.some((r) => r.foreign.length || r.failed.length) ? 1 : 0);
