# Alticcio: kopia Sylwka

Osobna kopia strony Alticcio i systemu rezerwacji (RSaaS) do własnych zmian. Gałąź `sylwek`.
Oryginał Nikodema leży w `../aiwebsites` i ta kopia go nie rusza.

## Jak włączyć

Kliknij dwa razy `Start.command` (w Finderze). Zostaw otwarte okno, które się pokaże. Zamknięcie okna wyłącza kopię.

| Co | Adres |
|---|---|
| Strona dla gościa | http://localhost:4321/ |
| Panel obsługi | http://localhost:4321/panel/ |
| Poczta (maile, które dostaliby goście) | http://localhost:4321/poczta/ |

Panel otwiera się bez hasła. Po „Wyloguj” widać ekran logowania, wpuszcza każdy e-mail i hasło.
Rezerwacja zrobiona na stronie pojawia się w panelu po sekundzie.
Po zmianie w kodzie wystarczy odświeżyć stronę.

Dane są zmyślone i każdego dnia zaczynają się od nowa. Poza godzinami otwarcia kopia udaje, że jest 18:10.

## Dlaczego z niczym nie koliduje

- Nie łączy się z prawdziwą bazą, nie wysyła maili ani powiadomień (`lokalnie/` podstawia bazę, pocztę i Cloudflare).
- Działa tylko na tym komputerze (127.0.0.1).
- `git push` jest zablokowany, więc nic stąd nie trafi na żywą stronę.

## Co gdzie jest

- `rsaas/client/` panel i formularz rezerwacji, wygląd panelu: `clients/sklepy/active/alticcio/panel/index.html`
- `clients/sklepy/active/alticcio/index.html` strona
- `lokalnie/` tylko na potrzeby kopii, nie przenosić na produkcję

Zmiana, która wymaga nowej funkcji w bazie, działa w kopii po dopisaniu w `rsaas/client/demo-api.js`.
Na produkcję potrzebuje jeszcze migracji w `rsaas/supabase/migrations/`.

Czego brakuje w prawdziwej bazie, zanim ta wersja panelu tam trafi:

- **Wielkość sali** (`dining_tables.room_scale`, liczba 0,75-2, domyślnie 1). Migracja 0012: kolumna, zapis w `staff_set_table_layout`,
  odczyt w `staff_config` i tam `version` 12. Bez niej panel działa, tylko nie pokazuje przycisków wielkości.

## Łączenie z wersją Nikodema

Pobranie jego nowości: `git fetch nikodem && git merge nikodem/main` (najpierw `git pull` w `../aiwebsites`).
W drugą stronę, w `../aiwebsites`, na osobnej gałęzi: `git pull ../alticcio-sylwek sylwek`. Push na `main` tam to publikacja na żywo.
