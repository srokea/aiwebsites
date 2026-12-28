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
