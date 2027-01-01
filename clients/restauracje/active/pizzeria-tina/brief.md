# Brief: Pizzeria Tina

Folder projektu: `clients/restauracje/active/pizzeria-tina/`
Stan danych: 31.12.2026. Dane z publicznych źródeł; z rozmowy 31.12.2026 wiemy o zamknięciu Alej, zgodzie na zdjęcia.
Drugi lokal tych samych właścicieli: `../rendez-vous/brief.md`.

## Lokal przy Al. 3 Maja 20: nieczynny
Potwierdzone w rozmowie 31.12.2026, zgodne z Google („Zamknięte na stałe”). Strona dotyczy **tylko Słowackiego 107**:
bez adresu, telefonu, drinków i zdjęć z Alej. Obecna strona nadal ten lokal reklamuje.

## Wariant strony
**Pro+** (decyzja z 31.12.2026): rezerwacja stolika przez RSaaS i zamówienia jedzenia online, płatność przy odbiorze.
Na razie bez panelu obsługi, dojdzie po poprawkach wyglądu. Strona działa w trybie pokazowym (`js/config.js`, `DEMO = true`),
co zrobić przed uruchomieniem: `URUCHOMIENIE.md`.

- Booksy: nie dotyczy tej branży. Pyszne.pl, Glovo, Wolt, Uber Eats: profilu nie znaleziono (same aplikacje niesprawdzone).
- Czy właściciele chcą zamówień i rezerwacji na stronie: DO POTWIERDZENIA (pokazujemy im gotową wersję)
- Główne CTA: „Zamów pizzę”, drugie: „Zarezerwuj stolik”, telefon w nagłówku

**Układ obu lokali (propozycja):** jedna domena miejscazesmakiem.pl, dwie pełne strony o osobnym wyglądzie i krótki
ekran wyboru lokalu. Zachowujemy adres `/pizzeria-tina/`, a `/restauracja-randez-vous/` przekierowujemy, jeśli
poprawimy literówkę. DO POTWIERDZENIA.

## Dane firmy
- **Nazwa:** Pizzeria Tina (Google, lokal Słowackiego 107)
- **Właściciel / kontakt:** spółka cywilna dwóch wspólników, nazwiska w CEIDG (NIP 7711011562). Rendez-Vous prowadzi **osobna** spółka tych samych wspólników. Z kim rozmawiamy: DO POTWIERDZENIA
- **Ile osób pracuje:** brak danych. Teksty w liczbie mnogiej („pieczemy”), tak jak na obecnej stronie
- **Adres:** ul. J. Słowackiego 107, 97-300 Piotrków Trybunalski (strona, Google); według strony „w nowej części miasta, obok Focus Mall”
- **Telefon:** 44 648 08 33 (strona, Google)
- **Drugi lokal:** Al. 3 Maja 20, nieczynny (rozmowa 31.12.2026), numeru 44 647 23 64 nie podawać
- **E-mail:** pizzeriatinatina.piotrkow@gmail.com (strona). W katalogach krążą też dwa inne adresy. DO POTWIERDZENIA
- **Domena:** ma miejscazesmakiem.pl, wspólną z Rendez-Vous (WordPress, wykonanie teema.pl). Dostęp do domeny mają raczej właściciele (rozmowa, 31.12.2026), DO POTWIERDZENIA. Domena tinapizzeria.pl z katalogów pokazuje pustą stronę hostingu

## Godziny otwarcia (Słowackiego 107)
| Dzień | Godziny |
|---|---|
| Poniedziałek | 12:00–22:00 |
| Wtorek | 12:00–22:00 |
| Środa | 12:00–22:00 |
| Czwartek | 12:00–22:00 |
| Piątek | 12:00–23:00 |
| Sobota | 12:00–23:00 |
| Niedziela | 12:00–22:00 |

Źródło: Google (31.12.2026) i dwa katalogi. Google pokazywał tydzień świąteczny, więc czwartek (31.12: 12–18:30)
bierzemy z katalogów. Obecna strona nie podaje godzin wcale. DO POTWIERDZENIA.

## Social media i rezerwacje
- **Facebook:** https://www.facebook.com/pizzeriatina („Tina”, 304 obserwujących; opis: „Nasza działalność prowadzona jest nieprzerwalnie od 1994 roku…”). Profil nie podaje miasta w widocznej części, więc przynależność DO POTWIERDZENIA. Są jeszcze dwie stare strony miejsca
- **Instagram, TikTok:** nie znaleziono
- **Wizytówka Google:** https://www.google.com/maps?cid=3505874228292720098
- **Link do wystawienia opinii w Google:** podaje klient

## Usługi
Dosłowna lista dań: `menu.md`. Grupy: 55 gotowych pizz i „Fantazja” do samodzielnego złożenia (26, 32 i 50 cm),
makarony, sałatki, shoarma, desery, napoje.
- Na miejscu, na wynos i z dowozem („Menu na wynos i dowóz”, PDF z 19.09.2026)
- Strefa dowozu, minimalna kwota i koszt: brak danych, DO POTWIERDZENIA

## Cennik
Pełny w `menu.md`. **Nie publikować bez potwierdzenia:** przy 11 pizzach obecna strona i PDF podają inne ceny
(np. Serowa 50 cm: 70 zł w PDF, 77 zł na stronie). Tabela różnic jest na początku `menu.md`.
Orientacyjnie: pizza 26 cm od 28 zł, 32 cm od 35 zł, 50 cm od 70 zł; makarony 33–44 zł; shoarma 42,50–48 zł.

## Opinie
- **Ocena i liczba:** 4,3 / 1154 opinie (Google, Słowackiego 107, 31.12.2026). Aleje: 4,4 / 1002, nie sumować
- **Cytaty** (dosłownie, z serwisu revieweuro.com, który wygląda na kopię opinii Google; przed publikacją znaleźć je w Google):
  - Michał, 10.08.2022: „Najlepsza pizza jaką jadłem nie tylko w Piotrkowie, ale i w Łodzi czy Warszawie. Edit: Pizza "Extra" znów tak jak dawniej, pychota!”
  - Martyna, 13.03.2022: „Bardzo dobra i bezkonkurencyjna pizza w Piotrkowie. Profesjonalna i sympatyczna obsługa. Ciasto pyszne i cienkie, świeże i dobrej jakości składniki. Mimo poniedziałku było wielu gości.”
  - Krzysztof, 01.05.2022: „Miła obsługa i pizza jaką lubię. Ponad dwadzieścia lat i nic się nie zmieniło. No może oprócz adresu adresu”
  - Piotr, 06.03.2020: „Pizza z dowozem bardzo dobra. Składników nie żałowali, ciasto nie było "ciapowate" jak to często się zdarza w innych pizzeriach. Polecam!”
- Cytaty mają kilka lat. Lepiej poprosić klienta o nowsze z jego wizytówki.
- **Co chwalą:** cienkie ciasto, smak bez zmian od lat, miła obsługa, odświeżony wystrój
- **Na co narzekają (do rozmowy, nie na stronę):** nikt nie odbiera telefonu przy zamówieniach, nierówna jakość, a jedna osoba w 2023 wytknęła nieaktualne ceny w menu na stronie

## O firmie
Tekst z obecnej strony: „miejsca posiadające swoisty oryginalny klimat, gdzie każdy z gości poczuje się doskonale,
smakując wyśmienite pizze, które wypiekamy już od 1991 roku na znakomitym cieście z sosami własnej receptury.”

**Rok założenia się nie zgadza:** strona mówi 1991, Facebook i rejestr 1994. „Od ponad 30 lat” jest prawdą
w obu wersjach. DO POTWIERDZENIA.

## Styl i branding
- **Skąd bierzemy paletę:** logo i zdjęcia sali po remoncie (2023)
- **Kolory** (orientacyjnie, dostroić z plików):
  - czerwień logo `#cb1517` (piksel z logo na stronie; w PDF jest ciemniejsza ceglana)
  - morski z kanap `#406779`
  - ciepłe drewno `#64412b`, rattan lamp `#866951`
- **Typografia / nastrój:** logo to prosty bezszeryfowy napis „Tina” z białym roślinnym ornamentem na czerwonej tabliczce. Miejsce jasne, rodzinne, bez zadęcia. Rattanowe lampy to znak rozpoznawczy sali
- **Styl z `design/STYLES.md`:** 00 (Default), strojony czerwienią i morskim
- Z Rendez-Vous łączy ją rodzaj logo, ale strony powinny być od razu odróżnialne

## Zdjęcia
Wszystkie z miejscazesmakiem.pl, WebP, bez metadanych. Zgoda na użycie jest (rozmowa, 31.12.2026).

| Folder | Co jest | Użycie |
|---|---|---|
| `photos/slowackiego-107/` | 7 ujęć sali po remoncie, 2023 | **hero i galeria** (najlepsze: `…1056361`) |
| `photos/jedzenie/` | 1 zbliżenie margherity, 1000 px | ostrożnie: z tej samej sesji co sala Rendez-Vous, może to być ich pizza |
| `photos/al-3-maja-20/` | 9 zdjęć ceglanych piwnic, 1000 px | nie używać, lokal nieczynny |
| `photos/archiwum/` | sala sprzed remontu, auto z logo | nie używać |
| `photos/logo/` | logo 264 px (PNG) i 1024 px (JPG z PDF) | oba za słabe do druku |

**Brakuje najważniejszego: zdjęć własnych pizz Tiny**, a do tego shoarmy, makaronów, zespołu, wejścia i logo w wektorze.

## Ton i copy
- Forma: „Zapraszamy”, do gościa bezpośrednio i ciepło
- Słowa klienta: „sosy własnej receptury”, „wypiekamy”, „skomponuj pizzę sam”, „świeżo wypiekana bułka pita”
- Unikać: „najlepsza w mieście” od siebie (mogą to mówić tylko cytaty), „restauracja premium”

## Czego klient nie chce
Brak danych, zapytać.

## Konkurencja (ddpiotrkow.pl, grudzień 2026)
Riposta 4,0 (1648 opinii), Sjesta 4,0 (1162), Esposito 4,0 (597, też na Słowackiego), Najs Spot 4,8 (571).
Tina ma lepszą ocenę niż trzy największe z tej listy.

## Argumenty do rozmowy
- Strona nadal kieruje gości do lokalu, który Google oznacza jako zamknięty na stałe
- Dwie wersje cen naraz, a PDF ucięty: brakuje w nim 11 pizz (nr 35–45, cała grupa z salami)
- Brak godzin otwarcia, puste zakładki napojów i alkoholi
- W aktualnościach wisi „Bal sylwestrowy 2018” z kontaktem do restauracji z Łodzi

## Do potwierdzenia z klientem
1. Który cennik jest aktualny: PDF czy strona?
2. Godziny otwarcia Słowackiego 107
3. Dowóz: strefa, minimum, koszt, do której godziny
4. Rok założenia: 1991 czy 1994
5. Jedna wspólna domena czy dwie osobne? Czy na pewno mają do niej dostęp?
6. Który Facebook jest ich i kto go prowadzi?
7. Zamówienia lub rezerwacje online: chcą czy nie?
8. E-mail na stronę
9. Logo w wektorze, nowe zdjęcia pizz
10. Czego na pewno nie chcą na stronie
