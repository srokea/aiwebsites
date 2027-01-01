// Usuwa z HTML-a notatki robocze (komentarze) i wkleja kartę dań z js/menu.json do dist/index.html (dla wyszukiwarek i osób bez JavaScriptu). Uruchamia build.sh.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { menuHtml, menuChips } from '../.rsaas/client/menu-html.js';
import { menuArt } from '../js/ilustracje.js';

const menu = JSON.parse(readFileSync(new URL('../js/menu.json', import.meta.url), 'utf8'));
let html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
for (const [mark, value] of [['<!-- MENU:KATEGORIE -->', menuChips(menu)], ['<!-- MENU:KARTA -->', menuHtml(menu, { art: menuArt })]]) {
  if (html.split(mark).length !== 2) throw new Error(`index.html: brak znacznika ${mark}`);
  html = html.replace(mark, () => value);
}
writeFileSync(new URL('../dist/index.html', import.meta.url), html);

const dist = new URL('../dist/', import.meta.url);
for (const f of readdirSync(dist, { recursive: true }).filter((x) => x.endsWith('.html'))) {
  const file = new URL(f.replaceAll('\\', '/'), dist);
  writeFileSync(file, readFileSync(file, 'utf8').replace(/[ \t]*<!--[\s\S]*?-->\n?/g, ''));
}
