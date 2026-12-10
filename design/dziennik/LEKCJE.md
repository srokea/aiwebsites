# Lekcje z poprawek

Ostatni przegląd: **2026-12-09** (pierwszy, zrobiony wstecz). Następny: `/design-lekcje` w styczniu
albo po 5 nowych stronach.

Skill `web-design` czyta ten plik przed każdą nową stroną. Sekcja „Rób od razu” to rzeczy, które
użytkownik poprawiał u wielu klientów. Mają być w PIERWSZEJ wersji, bez czekania na uwagę.

## Źródła pierwszego przeglądu

- 20 stron-wzorów: wszystkie z `clients/*/active/` poza betami (Alticcio, Filiżanka, Perfect Smile)
  i poza Glasomusem (to produkt, nie usługa lokalna), plus z `churned/`: Piękne Sztuki, Patent na
  Pazur, Metamorfoza, Julia Bednarska Make-up, Inaczej Szanel. 10 z nich zostało usuniętych z dysku
  10.11.2026 (commit 3c8189f), więc czytane są z historii gita: `git show 3c8189f^:<ścieżka>`.
- Historia gita (185 commitów od lipca): pierwsza wersja pliku a wersja końcowa.
- Zapisy rozmów: prawie puste (lokalnie sesje od 3.10, tylko jedna o stronie klienta).
- Ograniczenie: wiadomości commitów są często mało opisowe („zmiany”), a wiele stron weszło
  jednym commitem. Część poprawek z rozmów przepadła. Od teraz zbiera je dziennik.

## Rób od razu (powtarzało się u wielu klientów)

Liczba w nawiasie = u ilu stron to poprawiano albo do tego dochodzono.

1. **Nagłówek: telefon + ikony Facebooka/Instagrama obok** (9). Jeśli klient ma Booksy, Booksy
   jest głównym przyciskiem; jeśli klientka woli Messengera, Messenger. Gotowiec: SNIPPETS.md §2.
   Na telefonie przy 360 px sprawdź, czy nagłówek się mieści. Skróć CTA („Umów”) i zmniejsz
   odstępy, zanim użytkownik to zauważy (Granda, Piękne Sztuki).
2. **Nie ma cen = sekcja „Wycena”, nigdy wymyślone ceny** (5). Zamiast tabeli: 2–3 zdania, od czego
   zależy cena (rasa i stan sierści, wielkość ogrodu), ewentualnie kroki „jak wygląda wycena”,
   i CTA „Zapytaj o cenę” / „Zadzwoń po wycenę”. Wzór: Pudelek, Psia Łapka, Usługi Ogrodnicze.
3. **Cennik, gdy ceny są:** jedna linia na usługę, nazwa po lewej, cena po prawej, jedno zdanie
   opisu pod spodem; „od X zł” przy cenach zależnych od długości; dopisek, od czego zależy kwota,
   i data „ceny od…”. Przy długim cenniku kategorie z kotwicami. Ceny z Booksy przepisuj
   dokładnie i zostaw w kodzie komentarz, skąd są.
4. **Paleta i logo z materiałów klienta, nie wymyślone** (5). Zanim wybierzesz kolory, szukaj w
   `photos/` logo, ulotki, szyldu, wizytówki, wnętrza. Psia Łapka: z rdzy i Young Serif → żółć
   i Archivo Black z ulotki. Piękne Sztuki: z ciemnego luksusu → jasny motyw w kolorach logo.
   Logo przytnij i oczyść (Strefa Urody, Inaczej Szanel). Ze zdjęcia szyldu odtwórz płasko.
5. **Pierwszy ekran na telefonie** (15 z 20): H1 z nazwą, jedno konkretne zdanie lokalne (ulica,
   miasto, „dojeżdżam do Panny Młodej”), przycisk pełny + drugi z obrysem, pod nimi pasek zaufania
   „5,0 · 57 opinii w Google” z liczbą przez `data-opinie`.
6. **Opinie** (≥14): 3–6 prawdziwych cytatów podpisanych „Imię N. · Google/Booksy”, nad nimi
   oceny per platforma, pod spodem „Zostaw opinię” (link `writereview?placeid=`, zapytaj o niego).
   Nigdy wymyślonych opinii. Przy Booksy można dopisać usługę i osobę („pedicure u Zuzy”).
7. **Godziny ustalane indywidualnie = jedno zdanie, nie tabela** (Colibra: „godziny ustalamy
   z klientkami, przeważnie 11–18”). Tabela z „dziś” (SNIPPETS §3) tylko przy stałych godzinach.
   Godziny sprawdzaj dzień po dniu z briefem. Soboty zmieniały się u kilku klientów.
8. **Brakujące treści = uprzejmy placeholder do klientki, nie TODO i nie zmyślenie** (6). Wzór:
   „Miejsce na ceny. Wpisujemy je od razu, gdy prześlesz aktualny cennik.” Puste kafle zdjęć:
   kreskowana ramka „Miejsce na zdjęcie”. Przed oddaniem lista wszystkich placeholderów idzie do
   użytkownika.
9. **Nazwa firmy dokładnie jak w briefie.** Nie dopisuj brandu („Green Garden” u Usług
   Ogrodniczych trzeba było usuwać z title, og i aria). Nazwiska w opisach zespołu tylko za zgodą
   (Atelier: „Monika P.” → „Monika”).
10. **Pakiet techniczny od pierwszej wersji, nie po fakcie** (5–7): JSON-LD z właściwym typem
    (`BeautySalon`, `NailSalon`…), godzinami i `aggregateRating`; `canonical` i `og:url` z
    prawdziwą domeną (zapytaj, nie zostawiaj `DOMENA`); `og:image`; fonty lokalnie; `_headers`,
    `robots.txt`, `sitemap.xml`, `.assetsignore` (brief.md nie może być publiczny); `favicon.ico`
    + `apple-touch-icon.png` obok inline SVG; skip-link i `<main id>`; `maxlength` w formularzach.
11. **Galeria** (≥12): 6 kafli widocznych, reszta w lightboxie, kafle to `<button>` z
    `aria-label="Powiększ: …"`, pod spodem „Więcej na Instagramie/Facebooku”. SNIPPETS §1.
12. **„O mnie”: jedna osoba pisze „ja”, salon pisze „my”, konsekwentnie.** Teksty do klientów
    strony w 2. osobie („Zadzwoń”, „Opowiedz, co trzeba zrobić”). Dla kosmetyczek „o mnie” jest
    dodatkiem po usługach, nie warunkiem.

## Najważniejsza lekcja jakościowa

**Każda strona potrzebuje jednego własnego pomysłu z materiałów klienta.** Pięć stron, które
użytkownik uznał za najbardziej udane (Piękne Sztuki, Patent na Pazur, Metamorfoza, Julia
Bednarska, Inaczej Szanel), ma każda jeden wyróżnik:
- ornament ✦ pod nagłówkami i złoty skrypt;
- rzymskie numery kategorii;
- split-screen z bocznym paskiem według strony, którą wskazała klientka;
- cennik tygodniowy, który „schodzi” dzień po dniu z podświetlonym „Dziś”.

Późniejsze strony z `active/` są poprawne i lepiej sprzedają: Booksy, pasek zaufania, vouchery.
Ale są do siebie podobne: ten sam układ „O mnie”, te same kreski między sekcjami.

**Do zrobienia przy każdej stronie:** zapisz w decyzjach layoutu (krok 1 pętli) jeden wyróżnik
wynikający z klienta: z logo, zawodu, miejsca albo sposobu pracy. Nie może to być efekt dla efektu
(PRODUCT.md: bez „wow”). Ma to być detal, po którym stronę da się poznać.

## Wnioski o procesie

- **Kierunek wyglądu może zmienić się w całości** (Piękne Sztuki, Julia). Najtańszy moment na
  pytanie: brief. Zapytaj klientkę o jedną stronę, która jej się podoba, i jasny/ciemny motyw.
  Jeśli wskaże referencję, układ idzie za nią.
- **Dwie wersje do wyboru** (Atelier `index2.html`) pomagają przy niepewnym kierunku. Po wyborze
  drugą kasuj od razu.

## Sprzeczności zasad z praktyką (wprowadzone 9.12.2026 za zgodą)

| Zasada | Praktyka | Propozycja |
|---|---|---|
| DESIGN.md „Navigation”: na mobile chowaj linki sekcji, zostaw logo + telefon | nowsze strony mają poziomo przewijany pasek sekcji ze scroll-spy (Atelier, Ogrodnicze, NOVA, Piękna Sprawa i inne), starsze chowały | ✅ DESIGN.md: pasek sekcji dla stron z ≥4 sekcjami, chowanie dla krótkich |
| SKILL „Zasady treści”: zawsze per Pani/Pan | dotyczy wiadomości do właścicielki; treść strony jest konsekwentnie w 2. osobie | ✅ SKILL: do właścicielki per Pani/Pan, treść strony w 2. osobie |
| SKILL: Booksy widoczne w wariancie Website+ | zgodne, ale tylko 3/10 nowszych stron ma Booksy, reszta telefon | ✅ SKILL: telefon to domyślny główny przycisk w Basic |
| SKILL: „nie powtarzaj kolejności sekcji” | 8/10 stron ma tę samą kolejność i to działa | ✅ SKILL „Czego NIE robić”: stała kolejność OK, wyróżnik w szczególe od klienta |

## Strony odstające (nie wzorować się bez sprawdzenia)

- **Glasomus**: produkt, brak JSON-LD, polityki i canonical. Osobny przypadek.
- **Szkatulski**: ~~brak JSON-LD, hero po angielsku~~ poprawione w repo 9.12, czeka na publikację (na żywo stara wersja).
- **Colibra**: `_headers` i `.assetsignore` dodane 9.12; brak `robots`/`sitemap`, bo nie wiadomo, pod jaką domeną stoi (fonty sprawdzone 9.12: lokalne, Google Fonts
  występuje tylko w komentarzu). Dołożyć przy najbliższej zmianie.
- **Pudelek**: ~~brak `og:image`, „☎” w przycisku~~ poprawione i wdrożone 9.12.

## Panele i aplikacje (od 10.12.2026, zbierane na bieżąco)

Szczegóły w `alticcio/log.md` i `perfect-smile/log.md`. Do zatwierdzenia jako zasada przy najbliższym `/design-lekcje`.

- Ekran główny = tylko codzienne zakładki; rzadkie rzeczy i Wyloguj pod zębatką (Alticcio).
- Ekran startowy w barwach ikony skrótu zamiast tekstu „Sprawdzam…” (Alticcio).
- Akcja przenosząca element w inne miejsce zostawia widoczne potwierdzenie z przejściem tam (Perfect Smile).
- Zero komunikatów technicznych na ekranie („null”) (Alticcio).

## Historia przeglądów

| Data | Strony | Poprawek na stronę | Uwagi |
|---|---|---|---|
| 2026-12-09 | 20 (wstecz) | nie do policzenia (brak dziennika) | punkt startowy; od teraz liczy dziennik |
