# Cennik 2027 — grafika (granat + srebro)

- `cennik-2027.png`: 2382×3369 px (A4 w 3×), na Facebooka i do wysłania klientce.
- `cennik-2027.pdf`: A4, jedna strona, do druku. W PDF napisy są jednolicie srebrne (bez gradientu), bo podgląd PDF w macOS psuje tekst z gradientem.
- Źródło cen: plakat klientki z FB, przepisany 1:1 (lista także w `../brief.md`).
- Folder nie trafia na stronę (wykluczony w `../.assetsignore`).

Ponowny eksport po zmianie `cennik-2027.html` (z tego folderu):

```sh
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CH" --headless=new --hide-scrollbars --force-device-scale-factor=3 --window-size=794,1123 --virtual-time-budget=3000 --screenshot="$PWD/cennik-2027.png" "file://$PWD/cennik-2027.html"
"$CH" --headless=new --no-pdf-header-footer --virtual-time-budget=3000 --print-to-pdf="$PWD/cennik-2027.pdf" "file://$PWD/cennik-2027.html"
```
