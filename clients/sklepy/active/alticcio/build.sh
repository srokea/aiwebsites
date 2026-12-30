#!/bin/sh
# Build dla Cloudflare Pages: kopiuje do dist/ WYŁĄCZNIE pliki strony (allowlista).
# Bez tego Pages opublikowałby cały folder klienta: brief.md, UI.png, photos/, supabase/, tests/.
# Katalog functions/ zostaje na miejscu — Pages bierze go z katalogu głównego projektu, nie z dist/.
#
# RSaaS: wspólny kod rezerwacji leży w rsaas/ w katalogu głównym repo.
#   rsaas/client → dist/js/rsaas/   (przeglądarka)
#   rsaas/client + rsaas/server → .rsaas/   (dla functions/api/reserve.js; Pages kompiluje functions/ PO tym skrypcie)
set -eu
cd "$(dirname "$0")"
RSAAS="../../../../rsaas"
[ -d "$RSAAS/client" ] || { echo "BŁĄD: nie widzę $RSAAS/client" >&2; exit 1; }

rm -rf .rsaas
mkdir .rsaas
cp -R "$RSAAS/client" "$RSAAS/server" .rsaas/

rm -rf dist
mkdir dist
cp index.html stara.html index2.html privacy.html favicon.svg _headers _redirects dist/
cp -R logo fonts css js img panel podglad odwolaj en de uk dist/
mkdir -p dist/js/rsaas
cp "$RSAAS"/client/*.js dist/js/rsaas/
# supabase-js lokalnie (bez jsDelivr): rsaas/client/vendor → dist/js/rsaas/vendor
mkdir -p dist/js/rsaas/vendor
cp "$RSAAS"/client/vendor/*.js dist/js/rsaas/vendor/
# Service worker panelu (tylko powiadomienia push, bez cache) musi leżeć w /panel/, żeby jego zakres obejmował panel.
cp "$RSAAS/client/sw/panel-sw.js" dist/panel/sw.js
# Zły adres → 404 (bez 404.html Pages oddaje stronę główną z kodem 200), do tego pliki dla wyszukiwarek.
cp 404.html robots.txt sitemap.xml dist/

# Panel próbny /probny/: ten sam HTML co panel, ale na zmyślonych danych w przeglądarce (rsaas/client/demo-api.js).
# Powstaje z panel/index.html. Gdy zniknie któreś miejsce do podmiany, build się przerywa.
need() {
  grep -qF -- "$1" panel/index.html || { echo "BŁĄD: panel próbny: w panel/index.html nie ma już: $1" >&2; exit 1; }
}
need '<meta charset="UTF-8">'
need '<title>'
need '<meta name="robots" content="noindex'
need 'rel="manifest"'
need 'rel="apple-touch-icon"'
need '<div class="pn-preview">'
need "querySelector('.pn-preview')"
need '</main>'
need "import { createPanelApi } from '../js/rsaas/panel-api.js';"
need "mountPanel(document.getElementById('panel'), createPanelApi());"

# Zegar: poza godzinami otwarcia próbny panel udaje, że jest dziś 18:10. Zwykły skrypt w <head>, żeby zdążył przed resztą.
cat > .rsaas/probny-head.html <<'HTML'
<script>
  (function () {
    var Real = Date, p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Warsaw', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Real()).forEach(function (x) { p[x.type] = x.value; });
    var min = Number(p.hour) * 60 + Number(p.minute);
    if (min >= 720 && min < ({ Fri: 1440, Sat: 1440, Sun: 1320 }[p.weekday] || 1380)) return;
    var off = (1090 - min) * 60000;
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }
      static now() { return Real.now() + off; }
    };
  })();
</script>
HTML
cat > .rsaas/probny-bar.html <<'HTML'
<style>
  :root { --pn-demo: calc(60px + env(safe-area-inset-bottom, 0px)); }
  .pn-demo { position: fixed; left: 0; right: 0; bottom: 0; z-index: 25; display: flex; align-items: center; justify-content: center; gap: 12px; height: var(--pn-demo); padding: 0 12px env(safe-area-inset-bottom, 0px); background: var(--surface); border-top: 1px solid var(--border); font-size: .9rem; line-height: 1.25; }
  .pn-demo .pn-btn { flex: none; min-height: 44px; }
  @media (max-width: 479px) { .pn-demo { gap: 8px; font-size: .8rem; } .pn-demo .pn-btn { padding: 0 12px; font-size: .8rem; letter-spacing: 0; } }
  /* Pasek niczego nie zasłania: miejsce pod treścią, a przyklejone elementy stają nad nim. */
  body { padding-bottom: var(--pn-demo); }
  .pn-inline .pn-modal-foot { bottom: var(--pn-demo); }
  .pn-toast { bottom: calc(var(--pn-demo) + 12px); }
  @media (min-width: 768px) { .pn-side { max-height: calc(100dvh - var(--pn-demo)); } }
</style>
<div class="pn-demo"><p>Panel próbny. Dane są zmyślone, nic nie wychodzi na zewnątrz.</p><button type="button" class="pn-btn" id="pn-demo-reset">Zacznij od nowa</button></div>
HTML
cat > .rsaas/probny-start.js <<'JS'
  let storage = null;
  try { storage = window.sessionStorage; } catch { /* zablokowane: dane trzymają się do odświeżenia */ }
  const api = createDemoApi({ storage });
  document.getElementById('pn-demo-reset').addEventListener('click', () => {
    api.reset();
    history.replaceState(null, '', location.pathname);
    location.reload();
  });
  mountPanel(document.getElementById('panel'), api);
JS
mkdir dist/probny
sed -e 's|<title>.*</title>|<title>Panel próbny</title>|' \
  -e '/rel="manifest"/d' -e '/rel="apple-touch-icon"/d' \
  -e '/<div class="pn-preview">/d' -e "/querySelector('\.pn-preview')/d" \
  -e '/<meta charset="UTF-8">/r .rsaas/probny-head.html' \
  -e '/<\/main>/r .rsaas/probny-bar.html' \
  -e "s|import { createPanelApi } from '../js/rsaas/panel-api.js';|import { createDemoApi } from '../js/rsaas/demo-api.js';|" \
  -e "/mountPanel(document.getElementById('panel'), createPanelApi());/{" -e 'r .rsaas/probny-start.js' -e 'd' -e '}' \
  panel/index.html > dist/probny/index.html
if grep -qE 'createPanelApi|class="pn-preview"|serviceWorker\.register' dist/probny/index.html; then
  echo "BŁĄD: dist/probny/index.html ma nadal coś z prawdziwego panelu." >&2
  exit 1
fi

# Bezpiecznik: sekrety i pliki robocze nie mają prawa trafić do publikacji.
# Wyjątek tylko dla dist/js/rsaas/vendor: supabase-js zawiera literały 'sb_secret_' i 'service_role'
# do rozpoznawania typu klucza; to nie sekret.
HITS=$(grep -rIlE 'sb_secret_|service_role|TURNSTILE_SECRET' dist | grep -v '^dist/js/rsaas/vendor/' || true)
if [ -n "$HITS" ]; then
  echo "$HITS"
  echo "BŁĄD: w dist/ jest coś, co wygląda na sekret (lista wyżej). Przerywam." >&2
  exit 1
fi
for f in brief.md UI.png photos supabase tests functions lib .rsaas .dev.vars; do
  if [ -e "dist/$f" ]; then
    echo "BŁĄD: dist/$f nie powinien być publikowany." >&2
    exit 1
  fi
done

echo "dist/ gotowy: $(find dist -type f | wc -l | tr -d ' ') plików"
