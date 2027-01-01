# Alticcio (restauracja, beta RSaaS) — dziennik

- start: 2026 (strona + panel rezerwacji RSaaS), dziennik od 2026-12-10
- pierwszy prompt (sens): strona restauracji z rezerwacjami online i panelem dla obsługi na telefonie.

## Poprawki

| # | data | kategoria | uwaga użytkownika (parafraza) | co zmieniono | czy Claude mógł to przewidzieć? |
|---|---|---|---|---|---|
| 1 | 2026-12-10 | treść/ton | w panelu widać dziwny napis „null” | pasek powiadomień odfiltrowuje puste elementy (`panel-push.js`) | tak |
| 2 | 2026-12-10 | animacje | przy starcie skrótu napis „Sprawdzam uprawnienia…” wygląda słabo, ma być ekran marki | ekran startowy w kolorze marki z logo, chowa się, gdy panel gotowy | zasada |
| 3 | 2026-12-10 | kolor/typografia | ekran startowy czerwony z białym logo, jak ikona skrótu, nie czarny | tło `--red`, logo białe, `background_color` w manifeście też czerwony | zasada |
| 4 | 2026-12-10 | układ | ekran główny przytłoczony: „Wyloguj” w rogu, ramka powiadomień na górze, 6 zakładek | zębatka (Ustawienia, Wyloguj); Powiadomienia, Blokady, Statystyki, Restauracja jako podzakładki Ustawień; na górze tylko 3 codzienne zakładki | zasada |
| 6 | 2026-12-10 | animacje | po czerwonym ekranie dalej 1–2 s beżowego „Sprawdzam uprawnienia…” | ekran startowy chowa się dopiero po zniknięciu każdego napisu ładowania (był „Wczytuję…” przed „Sprawdzam…”) | tak |
| 7 | 2026-12-10 | nawigacja | Blokady, Statystyki i Restauracja wprost w menu zębatki, bez pośredniego ekranu Ustawień | menu: Powiadomienia, Blokady, Statystyki, Restauracja, Wyloguj; zębatka czerwona, gdy otwarta jest jedna z tych sekcji | nie |
| 5 | 2026-12-10 | proces | po aktualizacji telefon dalej pokazuje starą wersję skrótu | do przekazania: po wdrożeniu zamknąć skrót z listy ostatnich aplikacji | tak |
| 6 | 2027-01-01 | podgląd | w podglądzie na PC nie da się przesuwać w bok tego, co na telefonie przesuwa się palcem | rzędy łapie się myszką i ciągnie; wpisane na stałe do skilla web-design | tak |
| 7 | 2027-01-01 | galeria | po ostatnim zdjęciu w pasku ma wrócić pierwsze | karuzela bez końca w obie strony na telefonie; zasada w web-design | tak |

## Lekcje (aplikacje i panele, nie strony-wizytówki)

- Ekran główny panelu = tylko to, czego obsługa używa codziennie (max 3–4 zakładki). Rzadkie rzeczy (powiadomienia, blokady, statystyki, ustawienia, wyloguj) od razu pod zębatką, jako płaska lista w menu — bez pośredniego ekranu „Ustawienia” z podzakładkami.
- Ekran startowy testować od zimnego startu: chowa się po WSZYSTKICH stanach ładowania, nie po pierwszym.
- Aplikacja ze skrótu na telefonie dostaje od pierwszej wersji ekran startowy w barwach ikony skrótu (kolor tła ikony + logo w jej kolorze), zamiast tekstu technicznego typu „Sprawdzam…”. Ten sam kolor w `background_color` manifestu.
- Żaden komunikat techniczny („null”, „Sprawdzam uprawnienia”) nie może być widoczny dla klienta.
