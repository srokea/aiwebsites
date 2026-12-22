# Leady

Nowe leady robi komenda `/leads <branża> <miasta>` (skrypt `scripts/leady.mjs` + agenci
`lead-sprawdzacz`). Wynik wgrywa się do Cold Call: nisza → Ustawienia → „Dołóż leady z pliku CSV”.
Firmy, które już są w aplikacji, są pomijane.

## Skąd się biorą

- Google Maps, po kilka haseł na każdą miejscowość, aż do końca listy.
- Firmy, których w Mapach nie ma, a mają Booksy, Facebooka albo Instagram z numerem telefonu.
- Odpadają: zamknięte, inna branża, za daleko, powtórki, bez numeru. Każda z powodem w `odrzucone.csv`.

## Ocena (kolumna „Jakość” w Cold Call)

| ocena | co znaczy |
|---|---|
| 6 | ma własną działającą stronę (nie liczy się do statystyk) |
| 5 | ma Booksy, nie ma strony |
| 4 | aktywna firma bez strony: potwierdzony profil + sporo opinii albo obserwujących. Dzwonić najpierw |
| 3 | jeden profil albo dużo opinii w Google |
| 2 | tylko wizytówka Google z opiniami |
| 1 | prawie nic w internecie |
| 0 | **tylko ręcznie**: klient, którego nie chcemy liczyć. Scraper nigdy tego nie wpisuje |

Strona, która nie działa, to dla nas brak strony i dobry powód do telefonu (jest w notatce).
Do oceny liczą się tylko profile potwierdzone.

## Znaczki przy social mediach

- **niebieski**: poprawione ręcznie przez człowieka, zawsze wygrywa,
- **żółty**: sprawdzone przez Claude (zgadza się numer, adres, pełna nazwa albo logo; w notatce jest co),
- **szare kółko**: coś znalazł, ale nie ma pewności; link jest w notatce,
- **bez znaczka**: nie było czego porównać albo lead jest ze starego importu.

## Pliki

- `leads/robocze/<branża>-<miasto>-<data>/`: wyniki nowego scrapera. **Poza gitem**, bo repo jest
  publiczne. Zostaje tylko na komputerze, na którym powstało; właściwe miejsce leadów to aplikacja.
- `fryzjerzy/`, `kosmetyczki/`, `fotografowie/`, `stomatolodzy/`: stare pliki, też poza gitem (od 22.12.2026), tylko na komputerze Sylwestra, z innymi kolumnami i starą skalą ocen
  (tam 5 znaczyło „ma stronę”, a w aplikacji to 6).

Mała skala: jeden scrap naraz, tylko publiczne strony, bez logowania na nasze konta.
