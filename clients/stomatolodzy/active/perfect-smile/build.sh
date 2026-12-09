#!/bin/sh
# Build dla Cloudflare Pages: kopiuje do dist/ WYŁĄCZNIE pliki strony (allowlista).
# Bez tego Pages opublikowałby cały folder klienta: brief.md, inspo/, supabase/, tests/.
# Katalog functions/ zostaje na miejscu — Pages bierze go z katalogu głównego projektu, nie z dist/.
#
# DSaaS (na kodzie RSaaS): wspólny kod leży w rsaas/ i dsaas/ w katalogu głównym repo.
#   rsaas/client + dsaas/client → dist/js/rsaas/client, dist/js/dsaas/client   (przeglądarka)
#   rsaas/{server,client} + dsaas/{server,client} → .dsaas/   (dla functions/api/[[path]].js; Pages kompiluje functions/ PO tym skrypcie)
set -eu
cd "$(dirname "$0")"
ROOT="../../../.."
for d in rsaas/server rsaas/client dsaas/server dsaas/client; do
  [ -d "$ROOT/$d" ] || { echo "BŁĄD: nie widzę $ROOT/$d" >&2; exit 1; }
done

rm -rf .dsaas
mkdir -p .dsaas/rsaas .dsaas/dsaas
cp -R "$ROOT/rsaas/server" "$ROOT/rsaas/client" .dsaas/rsaas/
cp -R "$ROOT/dsaas/server" "$ROOT/dsaas/client" .dsaas/dsaas/

rm -rf dist
mkdir dist
[ -e index.html ] || echo "UWAGA: brak index.html — dist/ będzie bez strony głównej." >&2
for f in index.html privacy.html favicon.svg _headers robots.txt sitemap.xml; do
  if [ -e "$f" ]; then cp "$f" dist/; fi
done
for d in css js img fonts photos panel wypis opinia; do
  if [ -e "$d" ]; then cp -R "$d" dist/; fi
done

mkdir -p dist/js/rsaas/client dist/js/dsaas/client
for f in phone email dom format; do
  cp "$ROOT/rsaas/client/$f.js" dist/js/rsaas/client/
done
cp "$ROOT"/dsaas/client/*.js dist/js/dsaas/client/
# supabase-js lokalnie (CSP bez CDN)
mkdir -p dist/js/dsaas/client/vendor
cp "$ROOT"/dsaas/client/vendor/*.js dist/js/dsaas/client/vendor/
# konfiguracja strony: moduły dsaas importują ją jako '../config.js'
cp js/config.js dist/js/dsaas/config.js

# Bezpiecznik: sekrety i pliki robocze nie mają prawa trafić do publikacji.
# vendor/ pomijamy: biblioteka supabase-js zawiera literał 'sb_secret_' (rozpoznawanie typu klucza), to nie sekret.
if grep -rIlE 'sb_secret_|service_role|TURNSTILE_SECRET|CRON_SECRET|RESEND_API_KEY' --exclude-dir=vendor dist; then
  echo "BŁĄD: w dist/ jest coś, co wygląda na sekret (lista wyżej). Przerywam." >&2
  exit 1
fi
for f in brief.md photos-oryginaly inspo anty-inspo supabase tests functions .dsaas .dev.vars wrangler.jsonc; do
  if [ -e "dist/$f" ]; then
    echo "BŁĄD: dist/$f nie powinien być publikowany." >&2
    exit 1
  fi
done

echo "dist/ gotowy: $(find dist -type f | wc -l | tr -d ' ') plików"
