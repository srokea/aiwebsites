---
name: zdjecia
description: >-
  Przygotowanie zdjęć klienta przed wstawieniem na stronę: zmniejszanie, przycinanie do proporcji, konwersja do WebP, usuwanie GPS z metadanych. Użyj, gdy wstawiasz zdjęcia klienta, gdy ktoś mówi „zmniejsz zdjęcia”, „zdjęcia za ciężkie”, „przytnij zdjęcie”, „zrób WebP”, albo gdy Lighthouse narzeka na obrazy.
---

# Zdjęcia na stronę

Kadry i waga zdjęć to najczęstszy powód poprawek. Każde zdjęcie klienta przechodzi przez skrypt, zanim trafi do HTML.

## Kiedy

- wstawiasz zdjęcia klienta (hero, galeria, portret, oferta),
- zdjęcia są za ciężkie albo Lighthouse zgłasza obrazy (rozmiar, format, brak wymiarów),
- trzeba przyciąć zdjęcie do konkretnej proporcji.

## Komenda

```
node scripts/zdjecia.mjs <plik-lub-folder> [--out <folder>] [--max 1600] [--quality 78] [--crop 4:3|1:1|3:4|16:9] [--srcset]
```

- Wynik domyślnie ląduje w podfolderze `web/` obok zdjęć (albo w `--out`). Oryginały nie są ruszane.
- Skrypt obraca zdjęcie wg EXIF i usuwa wszystkie metadane. GPS z telefonu właścicielki to dane osobowe, nie może trafić na stronę.
- Nie powiększa małych zdjęć. Nazwy: małe litery, bez polskich znaków, spacje na `-`.
- `--crop` kadruje na twarz albo główny obiekt (automatycznie). Zawsze obejrzyj wynik, automat się myli.
- `--srcset` robi też wersję 800 px (`plik-800.webp`) i wypisuje gotowy `<img srcset=...>`.
- Na końcu jest tabela (wymiary i waga przed i po) oraz ostrzeżenia. Folder z wieloma zdjęciami: podaj folder (bez podfolderów).

Wejście: jpg, jpeg, png, webp. HEIC zwykle nie działa. Poproś klienta o JPG albo wyeksportuj z Podglądu.

## Proporcje

| Miejsce | Proporcja |
|---|---|
| Hero na desktopie | 16:9 albo 4:3 |
| Hero na telefonie, gdy zdjęcie jest pionowe | osobny kadr pionowy 3:4 przez `<picture>` |
| Galeria | 1:1 albo 4:3 (jedna proporcja w całej galerii) |
| Portret właścicielki / właściciela | 3:4 |

`<picture>` dla hero z pionowym zdjęciem:

```html
<picture>
  <source media="(max-width: 700px)" srcset="hero-mobile.webp" width="900" height="1200">
  <img src="hero.webp" width="1600" height="900" alt="..." decoding="async">
</picture>
```

Zrób dwa przebiegi: `--crop 16:9` na desktop i `--crop 3:4 --max 1200 --out ...` na telefon (nazwy plików nadaj ręcznie, żeby się nie nadpisały).

## Limity wagi

- hero: do 300 KB,
- galeria i reszta: do 150 KB.

Skrypt ostrzega powyżej 300 KB. Dla galerii pilnuj 150 KB sam: obniż `--max` (1200 wystarcza) albo `--quality` (do 70).

## Zasady w HTML

- Zawsze `width` i `height` w `<img>` (brak skoków układu). Skrypt podaje je w fragmencie `--srcset`.
- `loading="lazy"` wszędzie poza pierwszym ekranem. Hero i logo bez lazy.
- `alt` opisowy, po polsku, krótko: co jest na zdjęciu („Fryzjer przycina brodę klientowi”), nie „zdjęcie 3”. Zdjęcia czysto dekoracyjne: `alt=""`.
- Zdjęcia klienta to jego treść: żadnych filtrów, retuszu ani zmiany kolorów. Tylko rozmiar, kadr i format.

## Oryginały

Oryginały zostają w repo (folder klienta), ale nie trafiają na serwer. Jeśli folder z oryginałami jest w folderze strony, dopisz go do `.assetsignore` tej strony (np. `photos-oryginaly`). Bez tego publiczny będzie każdy plik w folderze i wyjdą ciężkie zdjęcia z GPS-em.

Przed publikacją sprawdź, że w HTML są tylko pliki z `web/`, a nie oryginały.
