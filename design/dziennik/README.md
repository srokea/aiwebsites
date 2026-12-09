# Dziennik projektowy stron

Po co: lekcje z poprawek giną razem z rozmową. Dziennik zapisuje, czym pierwsza wersja strony
różniła się od tego, co ostatecznie poszło na żywo, i co użytkownik kazał poprawiać po drodze.
Co jakiś czas `/design-lekcje` szuka w dziennikach powtórek, a powtórki trafiają do zasad
(`web-design/SKILL.md`, `design/*.md`). Miara sukcesu: coraz mniej poprawek na stronę.

## Co gdzie leży

```
design/dziennik/
  README.md            ten plik
  LEKCJE.md            wynik przeglądów: powtarzające się poprawki i co z nimi zrobiono
  <klient>/log.md      dziennik jednej strony (w repo)
screenshots/dziennik/<klient>/przed/   zrzuty pierwszej wersji (poza gitem, .gitignore)
screenshots/dziennik/<klient>/po/      zrzuty wersji opublikowanej (poza gitem)
```

Dziennik NIE leży w folderze klienta, żeby nic z niego nie trafiło na serwer przy publikacji.
`<klient>` = nazwa folderu klienta z `clients/<nisza>/<active|churned>/`.

## Kiedy się pisze (robi to Claude, bez przypominania)

1. **Przed:** gdy pierwsza wersja nowej strony (albo pełnej przebudowy) jest gotowa do pokazania:
   `node scripts/screenshot.mjs clients/<nisza>/active/<klient> --out screenshots/dziennik/<klient>/przed`
   i założenie `log.md` z szablonu niżej.
2. **Poprawki:** każda uwaga użytkownika do wyglądu, treści albo działania strony = jedna linia
   w tabeli. Także drobne („mniejszy nagłówek”). Nie zapisuj poleceń technicznych bez związku
   z jakością strony (np. „zrób commit”).
3. **Po:** w `/ship`, przed publikacją:
   `node scripts/screenshot.mjs <folder> --out screenshots/dziennik/<klient>/po`
   i wypełnienie sekcji „Po” w `log.md`.

Drobna poprawka istniejącej strony (według „Skali reakcji” w `web-design`) nie zakłada nowego
dziennika. Jeśli dziennik klienta istnieje, dopisz linię do tabeli.

## Szablon log.md

```markdown
# <Firma> (<nisza>) — dziennik

- start: RRRR-MM-DD, wariant: Basic / Website+ / Pro+, styl: 00 / 07 / ...
- pierwszy prompt (sens, 1–2 zdania):

## Poprawki

| # | data | kategoria | uwaga użytkownika (parafraza) | co zmieniono | czy Claude mógł to przewidzieć? |
|---|---|---|---|---|---|

## Po

- opublikowano: RRRR-MM-DD, adres:
- liczba poprawek: N, rund: N
- co z pierwszej wersji przetrwało bez zmian:
- jedna lekcja na przyszłość (jeśli jest):
```

Kategorie (stałe, żeby dało się liczyć): układ, treść/ton, CTA/kontakt, zdjęcia, mobile,
nawigacja, cennik, opinie, formularz, dostępność, SEO, wydajność, prawne, kolor/typografia,
animacje, proces (sposób pracy Claude'a), inne.

Kolumna „czy Claude mógł to przewidzieć?”: `tak` (było w briefie, zasadach albo zdjęciach),
`nie` (gust albo nowa informacja), `zasada` (powinno być zasadą, a nie jest). Przegląd
skupia się na `tak` i `zasada`.

## Prywatność

Bez telefonów, adresów, nazwisk i treści prywatnych rozmów z klientem. Nazwa firmy wystarczy.
