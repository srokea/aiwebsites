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
for f in index.html privacy.html 404.html favicon.svg _headers robots.txt sitemap.xml; do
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
# Wzorce: nazwy zmiennych z sekretami, klucze sb_secret_, JWT (service_role to JWT: eyJ….eyJ…) i klucze Resend (re_…).
# Wyjątek tylko dla konkretnej ścieżki dist/js/dsaas/client/vendor (supabase-js zawiera literał 'sb_secret_' i
# 'service_role' do rozpoznawania typu klucza; to nie sekret). Inne katalogi „vendor” są sprawdzane.
SECRET_RE='sb_secret_|service_role|TURNSTILE_SECRET|CRON_SECRET|RESEND_API_KEY|SUPABASE_SECRET_KEY|SMTP_PASSWORD|eyJ[A-Za-z0-9_-]{20,}\.eyJ|(^|[^A-Za-z0-9])re_[A-Za-z0-9_]{20,}'
HITS=$(grep -rIlE "$SECRET_RE" dist | grep -v '^dist/js/dsaas/client/vendor/' || true)
if [ -n "$HITS" ]; then
  echo "$HITS"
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
