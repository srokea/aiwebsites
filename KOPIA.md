# Alticcio: kopia Sylwka

Osobna kopia strony Alticcio i systemu rezerwacji (RSaaS) do własnych zmian. Gałąź `sylwek`.
Oryginał Nikodema leży w `../aiwebsites` i ta kopia go nie rusza.

## Dla Nikodema: jak to ściągnąć i otworzyć

Gałąź `sylwek` w repo `aiwebsites`. Najwygodniej do osobnego folderu, wtedy Twoja praca zostaje nietknięta:

```
git clone --branch sylwek --single-branch https://github.com/srokea/aiwebsites.git alticcio-sylwek
```

Potem kliknij dwa razy `Start.command` (Mac) albo w terminalu: `node lokalnie/serwer.mjs` i wejdź na http://localhost:4321/.
Na Windowsie uruchom to drugie w Git Bash (build potrzebuje `sh`); tam nie było to sprawdzane.
Wystarczy Node, bez `npm install` i bez żadnych kluczy.

Co jest nowe względem `main`: cały panel (układ, pulpit, siatka, plan sali, okno stolika, kalendarz), a na stronie karta w trzech blokach
i kanciasta rezerwacja. Nie łącz tego z `main` bez przeczytania „Czego brakuje w prawdziwej bazie” niżej: push na `main` publikuje na żywo.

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
- Zwykły `git push` w folderze Sylwka jest zablokowany. Gałąź `sylwek` wysyła się na GitHuba świadomie, pełną komendą (niżej).
- Cloudflare wystawia w internecie każdą wypchniętą gałąź, podłączoną do **prawdziwej** bazy. Dlatego opis ostatniego commita przed wysłaniem
  musi zaczynać się od `[CF-Pages-Skip]`: wtedy nic się nie publikuje.

## Co gdzie jest

- `rsaas/client/` panel i formularz rezerwacji, wygląd panelu: `clients/sklepy/active/alticcio/panel/index.html`
- `clients/sklepy/active/alticcio/index.html` strona
- `lokalnie/` tylko na potrzeby kopii, nie przenosić na produkcję

Zmiana, która wymaga nowej funkcji w bazie, działa w kopii po dopisaniu w `rsaas/client/demo-api.js`.
Na produkcję potrzebuje jeszcze migracji w `rsaas/supabase/migrations/`.

Czego brakuje w prawdziwej bazie, zanim ta wersja panelu tam trafi:

- **Wielkość sali** (`dining_tables.room_scale`, liczba 0,75-2, domyślnie 1). Migracja 0012: kolumna, zapis w `staff_set_table_layout`,
  odczyt w `staff_config` i tam `version` 12. Bez niej panel działa, tylko nie pokazuje przycisków wielkości.
- **Kanapa** jako kształt stolika (`dining_tables.shape`, wartość `booth`). Ta sama migracja 0012: dopisać do warunku kolumny i do sprawdzania
  w `staff_set_table_layout`. Bez niej panel nie pokazuje przycisku „Kanapa”.
- **Ile minut przed rezerwacją stolik na nią czeka** (ustawienie `soon_min`, liczba 15-240, domyślnie 90). Ta sama migracja 0012: kolumna
  w ustawieniach, odczyt w `staff_config` i w odczycie ustawień, zapis w zmianie ustawień. Bez niej panel przyjmuje 90 i nie pokazuje tego pola.

Lista oczekujących zniknęła z panelu. Funkcje w bazie (`staff_waitlist*`) i w `panel-api.js` zostały nietknięte.

## Jak panel rozumie salę

Rezerwacje to mała część ruchu, a obsługa nie ma czasu klikać. Dlatego panel działa też wtedy, gdy nikt niczego nie zaznacza.

| Sytuacja | Co pokazuje panel | Czy trzeba klikać |
|---|---|---|
| Rezerwacja daleko (ponad 90 minut, czas z ustawień) | biały, „wolny”: można sadzać gości | nie |
| Rezerwacja za mniej niż 90 minut | żółty, „rezerwacja od 19:00”: kto teraz usiądzie, raczej nie zdąży wyjść | nie |
| Ktoś teraz siedzi | zielony, „zajęty do 20:30” | nie |
| Goście nie przyszli po 15 minutach (czas z ustawień) | „Powinni już być, +20 min”: Przyszli czy Nie przyszli | warto, bo „Nie przyszli” zwalnia stolik |
| Nikt nie odpowiedział przez kolejne 30 minut | zielony, przyjmujemy, że siedzą | nie, a „Nie przyszli” dalej działa |
| Minął koniec rezerwacji | stolik zwalnia się sam | nie, chyba że siedzą dłużej: „+30 min” |
| Dwie osoby przy stoliku na cztery | cały stolik zajęty, zamalowane dwa krzesła z czterech | nie |
| Ktoś usiadł bez rezerwacji | nic, dopóki obsługa nie zaznaczy | nie. Kto chce: „+ Gość”, liczba osób i stuknięcie w stolik na planie. Nie pytamy, na ile: panel pisze „zajęty od 16:05”, a stolik zwalnia się sam po 90 minutach albo po „Goście wyszli”. Zaznaczonego stolika strona nie odda komuś innemu |

„Wolny” znaczy „nic o nim nie wiadomo”, a nie „na pewno pusty”: ktoś mógł usiąść bez wpisania. Dlatego panel nie pokazuje liczby wolnych stolików ani procentu zajętości.
Zasady są w `rsaas/client/floor-plan.js` (`presence`, `ASK_MIN`).

## Łączenie z wersją Nikodema

Pobranie jego nowości: `git fetch nikodem && git merge nikodem/main` (najpierw `git pull` w `../aiwebsites`).
Wysłanie swojej wersji na GitHuba: `git push https://github.com/srokea/aiwebsites.git sylwek:sylwek` (pamiętaj o `[CF-Pages-Skip]`).
W drugą stronę, w `../aiwebsites`, na osobnej gałęzi: `git pull ../alticcio-sylwek sylwek`. Push na `main` tam to publikacja na żywo.
