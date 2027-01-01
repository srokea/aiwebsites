// Kopia lokalna Alticcio: strona gościa, panel i poczta na zmyślonych danych. Instrukcja: KOPIA.md.
// Nic nie wychodzi na zewnątrz: słucha tylko na 127.0.0.1, fetch po stronie serwera jest odcięty,
// a przeglądarce CSP pozwala łączyć się wyłącznie z tym serwerem.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBase } from './baza.mjs';
import { handleApi } from '../rsaas/server/api.js';
import { nowMinutes, todayInWarsaw, isoWeekday } from '../rsaas/client/format.js';

const PORT = Number(process.env.PORT) || 4321;
const ORIGIN = `http://localhost:${PORT}`;
const HERE = fileURLToPath(new URL('.', import.meta.url));
const SITE = join(HERE, '../clients/sklepy/active/alticcio');
const RSAAS = join(HERE, '../rsaas');
const DIST = join(SITE, 'dist');
const DATA = process.env.KOPIA_DANE || join(HERE, '.dane');
const RESTART = 75;       // Start.command uruchamia serwer od nowa

// ——— Zegar: poza godzinami otwarcia kopia udaje 18:10, żeby w panelu zawsze coś się działo ———

const MIN = 60000;
const isOpen = (t) => {
  const min = nowMinutes(new Date(t));
  return min >= 720 && min < (isoWeekday(todayInWarsaw(new Date(t))) === 7 ? 1260 : 1380);
};
let offset = 0;
function now() {
  const real = Date.now();
  if (isOpen(real)) offset = 0;
  else if (!offset || !isOpen(real + offset) || todayInWarsaw(new Date(real)) !== todayInWarsaw(new Date(real + offset))) offset = (1090 - nowMinutes(new Date(real))) * MIN;
  return real + offset;
}

// ——— Dane ———

mkdirSync(DATA, { recursive: true });
const file = (key) => join(DATA, `${key}.json`);
const storage = {
  getItem: (key) => (existsSync(file(key)) ? readFileSync(file(key), 'utf8') : null),
  setItem: (key, value) => writeFileSync(file(key), value),
  removeItem: (key) => rmSync(file(key), { force: true }),
};
const changes = [];
let last = Date.now();       // po restarcie numery rosną dalej, więc otwarte karty niczego nie przegapią
const base = createBase({
  now,
  storage,
  onChange(kind, dates) {
    changes.push({ n: ++last, kind, dates });
    if (changes.length > 200) changes.shift();
  },
});

// ——— Odcięcie od sieci po stronie serwera ———

globalThis.fetch = async (url, init) => {
  const { host, pathname } = new URL(url);
  if (host === 'baza.kopia') {
    const fn = base.rpc[pathname.split('/').pop()];
    return fn ? Response.json(fn(JSON.parse(init.body))) : Response.json({ code: 'brak funkcji w kopii' }, { status: 404 });
  }
  if (host === 'challenges.cloudflare.com') return Response.json({ success: true });
  throw new Error(`Kopia lokalna nie łączy się z ${host}`);
};
const ENV = { RESTAURANT_SLUG: 'alticcio', SUPABASE_URL: 'https://baza.kopia', SUPABASE_SECRET_KEY: 'kopia', TURNSTILE_SECRET_KEY: 'kopia' };
const BRAND = { accent: '#C41E1E', background: '#F5EFE3', tagline: 'restauracja i wine bar' };       // jak functions/api/[[path]].js
const mailer = { channel: 'kopia', async send({ to, subject, html }) { base.addMail({ to, subject, html }); } };

// ——— Budowanie strony i odświeżanie po zmianie w kodzie ———

let building = build();
function build() {
  return new Promise((resolve) => {
    execFile('sh', [join(SITE, 'build.sh')], (err, stdout, stderr) => {
      console.log(err ? `BŁĄD budowania:\n${stdout}${stderr}` : `${new Date().toLocaleTimeString('pl')} zbudowane`);
      resolve();
    });
  });
}
let wait;
function changed(path) {
  clearTimeout(wait);
  wait = setTimeout(() => {
    if (/(^|\/)(server\/|demo-api\.js|format\.js|i18n\.js|phone\.js|email\.js)/.test(path)) process.exit(RESTART);
    building = building.then(build);
  }, 200);
}
watch(SITE, { recursive: true }, (_, path) => { if (path && !/^(dist|\.rsaas)(\/|$)/.test(path)) changed(path); });
watch(RSAAS, { recursive: true }, (_, path) => { if (/^(client|server)\//.test(path ?? '')) changed(path); });
watch(HERE, (_, path) => { if (path?.endsWith('.mjs')) process.exit(RESTART); });

// ——— Pliki podmieniane w kopii ———

const SWAP = {
  '/js/rsaas/supabase-client.js': 'klient-supabase.js',
  '/js/rsaas/panel-api.js': 'klient-panel.js',
  '/js/rsaas/lokalne-zmiany.js': 'lokalne-zmiany.js',
  '/lokalnie/turnstile.js': 'turnstile.js',
};
function must(text, from, to) {
  if (typeof from === 'string' ? !text.includes(from) : !from.test(text)) throw new Error(`Kopia: nie ma już w pliku: ${from}`);
  return text.replace(from, to);
}
const TRANSFORM = {
  '/js/config.js': (t) => must(must(t, /SUPABASE_URL = '[^']*'/, "SUPABASE_URL = ''"), /SUPABASE_PUBLISHABLE_KEY = '[^']*'/, "SUPABASE_PUBLISHABLE_KEY = 'kopia'"),
  '/js/rsaas/booking-api.js': (t) => must(t, 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', '/lokalnie/turnstile.js'),
};
/** Licznik opinii wypada, zegar jak na serwerze, w tytule karty widać, że to kopia. */
const html = (text) => text
  .replace(/<script src="https:\/\/opinie-licznik[^>]*><\/script>/g, '')
  .replace(/<title>/, '<title>[KOPIA] ')
  .replace(/<meta charset="UTF-8">/i, (m) => `${m}${offset ? `<script>(function(R,o){window.Date=class extends R{constructor(...a){if(a.length)super(...a);else super(R.now()+o)}static now(){return R.now()+o}}})(Date,${offset})</script>` : ''}`);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4',
};
const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "connect-src 'self'; form-action 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com; frame-ancestors 'self'",
};

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
function mailPage() {
  const list = base.mails().map((m) => `<details><summary><b>${escape(m.subject)}</b><span>do: ${escape(m.to)}</span></summary>
    <iframe sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${escape(`<base target="_blank">${m.html}`)}"></iframe></details>`).join('');
  return `<!DOCTYPE html><html lang="pl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>[KOPIA] Poczta</title>
  <style>body{max-width:720px;margin:0 auto;padding:24px 16px;font:16px/1.5 system-ui;color:#222}summary{cursor:pointer;padding:14px 0;border-bottom:1px solid #ddd}summary span{display:block;color:#666;font-size:14px}iframe{width:100%;height:640px;border:1px solid #ddd;margin:12px 0}</style></head>
  <body><h1>Poczta</h1><p>Maile, które dostaliby goście i restauracja. Nic nie zostało wysłane. Odśwież stronę po nowej rezerwacji.</p>${list || '<p>Na razie pusto. Zrób rezerwację na stronie.</p>'}</body></html>`;
}

// ——— Serwer ———

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 100_000) throw new Error('za duże żądanie'); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

async function answer(req) {
  const url = new URL(req.url, ORIGIN);
  const path = decodeURIComponent(url.pathname);
  const json = (data) => Response.json(data, { headers: HEADERS });
  if (base.day() !== todayInWarsaw(new Date(now()))) base.api.reset();       // nowy dzień: świeże dane, jak w panelu próbnym

  if (path === '/lokalnie/zmiany') {
    const from = Number(url.searchParams.get('od')) || last;
    return json({ last, changes: changes.filter((c) => c.n > from) });
  }
  if (path === '/poczta' || path === '/poczta/') return new Response(mailPage(), { headers: { ...HEADERS, 'content-type': TYPES['.html'] } });

  if (req.method === 'POST') {
    // Obca strona otwarta w przeglądarce nie może nic tu zapisać.
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return new Response('', { status: 403 });
    const text = await body(req);
    if (path.startsWith('/api/')) return handleApi({ request: new Request(new URL(req.url, `http://${req.headers.host}`), { method: 'POST', headers: req.headers, body: text }), env: ENV, waitUntil() {} }, { brand: BRAND, mailer });
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = path.split('/').pop();
      return Object.hasOwn(base.rpc, name) ? json(base.rpc[name](JSON.parse(text))) : new Response('', { status: 404 });
    }
    if (path === '/lokalnie/panel') {
      const { method, args } = JSON.parse(text);
      if (!Object.hasOwn(base.api, method)) return new Response('', { status: 404 });
      return json((await base.api[method](...args)) ?? null);
    }
    return new Response('', { status: 404 });
  }

  await building;
  const swap = SWAP[path];
  if (swap) return new Response(await readFile(join(HERE, swap)), { headers: { ...HEADERS, 'content-type': TYPES['.js'] } });

  let target = normalize(join(DIST, path));
  if (target !== DIST && !target.startsWith(DIST + sep)) return new Response('', { status: 404 });
  let status = 200;
  const info = await stat(target).catch(() => null);
  if (info?.isDirectory()) {
    if (!path.endsWith('/')) return new Response('', { status: 302, headers: { location: `${path}/${url.search}` } });
    target = join(target, 'index.html');
  } else if (!info && existsSync(`${target}.html`)) target += '.html';
  if (!existsSync(target)) { target = join(DIST, '404.html'); status = 404; }
  const ext = extname(target);
  const transform = TRANSFORM[path];
  let content = await readFile(target);
  if (transform) content = transform(content.toString('utf8'));
  else if (ext === '.html') content = html(content.toString('utf8'));
  return new Response(content, { status, headers: { ...HEADERS, 'content-type': TYPES[ext] ?? 'application/octet-stream' } });
}

const server = createServer(async (req, res) => {
  try {
    const r = await answer(req);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    console.error(req.method, req.url, err);
    res.writeHead(500).end();
  }
});
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Kopia już działa: ${ORIGIN}` : err);
  process.exit(1);
});
now();
server.listen(PORT, '127.0.0.1', () => console.log(`\nStrona gościa:  ${ORIGIN}/\nPanel obsługi:  ${ORIGIN}/panel/\nPoczta:         ${ORIGIN}/poczta/\n\nZostaw to okno otwarte. Zamknięcie okna wyłącza kopię.\n`));
