// Serwer lokalny dla render.mjs: zbudowana strona (dist) z podmienionym API panelu + strona-scena. Nic nie łączy się z siecią.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, '..', '..', 'clients/sklepy/active/alticcio/dist');
const CZCIONKA = [process.env.CZCIONKA, join(homedir(), 'AppData/Local/Microsoft/Windows/Fonts/Helvetica-Bold.ttf'), 'C:/Windows/Fonts/arialbd.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'].find((p) => p && existsSync(p));
const TYPES = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.png':'image/png', '.webp':'image/webp', '.css':'text/css', '.ttf':'font/ttf' };
export async function start() {
  if (!existsSync(join(DIST, 'panel/index.html'))) throw new Error('Najpierw zbuduj stronę: bash clients/sklepy/active/alticcio/build.sh');
  const srv = createServer((q, r) => {
    let p = new URL(q.url, 'http://x').pathname;
    if (p.endsWith('/')) p += 'index.html';
    try {
      const file = p === '/mock.js' ? join(HERE, 'mock.js') : p === '/scena.html' ? join(HERE, 'scena.html') : p === '/montaz.ttf' ? CZCIONKA : join(DIST, normalize(p));
      let body = readFileSync(file);
      if (p === '/panel/index.html') {
        body = String(body)
          .replace("import { createPanelApi } from '../js/rsaas/panel-api.js';", "import { api } from '/mock.js';")
          .replace('createPanelApi()', 'api');
        if (!body.includes('/mock.js')) throw new Error('nie udało się podmienić API panelu');
      }
      r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      r.end(body);
    } catch { r.writeHead(404); r.end(); }
  });
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}
