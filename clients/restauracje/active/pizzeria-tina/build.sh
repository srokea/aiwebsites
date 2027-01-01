#!/bin/sh
# Build dla Cloudflare Pages (Root directory = ten folder, Build command = sh build.sh, Output = dist).
# Do dist/ trafiają WYŁĄCZNIE pliki strony (allowlista). functions/ zostaje na miejscu, Pages bierze go stąd.
set -eu
cd "$(dirname "$0")"
RSAAS="../../../../rsaas"
[ -d "$RSAAS/client" ] || { echo "BŁĄD: nie widzę $RSAAS/client" >&2; exit 1; }

rm -rf .rsaas dist
mkdir -p .rsaas dist/js/rsaas/vendor
cp -R "$RSAAS/client" "$RSAAS/server" .rsaas/
echo '{"type":"module"}' > .rsaas/package.json

cp privacy.html regulamin.html 404.html favicon.svg apple-touch-icon.png _headers robots.txt dist/
cp -R logo fonts css img odwolaj zamowienie podglad dist/
cp js/*.js js/menu.json dist/js/
# Tylko moduły strony gościa. Panelu obsługi jeszcze tu nie ma (dojdzie po zmianach wyglądu).
for m in booking booking-api cancel cancel-api dom email format guest-demo-api hours hours-format i18n inquiry \
  menu-html order order-api order-logic order-status phone supabase-client; do
  cp "$RSAAS/client/$m.js" dist/js/rsaas/
done
MISSING=$(grep -rhoE "from '\./[a-z0-9-]+\.js'" dist/js/rsaas/*.js | sed "s/from '\.\///;s/'//" | sort -u | while read -r m; do [ -f "dist/js/rsaas/$m" ] || echo "$m"; done)
[ -z "$MISSING" ] || { echo "BŁĄD: brakuje modułów: $MISSING" >&2; exit 1; }
cp "$RSAAS"/client/vendor/*.js dist/js/rsaas/vendor/
node narzedzia/zbuduj.mjs

HITS=$(grep -rIlE 'sb_secret_|service_role|TURNSTILE_SECRET' dist | grep -v '^dist/js/rsaas/vendor/' || true)
[ -z "$HITS" ] || { echo "BŁĄD: w dist/ jest coś, co wygląda na sekret: $HITS" >&2; exit 1; }
for f in brief.md menu.md photos _zrodla functions narzedzia .rsaas .dev.vars; do
  [ ! -e "dist/$f" ] || { echo "BŁĄD: dist/$f nie powinien być publikowany." >&2; exit 1; }
done
echo "dist/ gotowy: $(find dist -type f | wc -l | tr -d ' ') plików"
