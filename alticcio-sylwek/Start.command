#!/bin/sh
# Kliknij dwa razy, żeby włączyć kopię Alticcio (strona + panel na zmyślonych danych).
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || PATH="$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ "$1" = "--bez-okna" ] || (sleep 2; open "http://localhost:${PORT:-4321}/panel/") &
while :; do
  node lokalnie/serwer.mjs
  [ $? -eq 75 ] || break
done
