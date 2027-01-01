# RSaaS — co dostaje restauracja (ściąga na prezentację i domknięcie klienta)

Każda funkcja: **co robi**, **jak jest domyślnie**, **co da się zmienić**.

Dwa rodzaje ustawień:
- **⚙️ ustawienie restauracji.** Zmieniamy je dla jednego klienta: w `new_restaurant.sql` przy wdrożeniu albo jednym `update` w Supabase. Większość z nich właściciel zmienia sam w panelu, w zakładce „Ustawienia” (sekcja 13).
- **🔒 stałe w systemie.** Jedna wartość dla wszystkich restauracji. Zmiana oznacza zmianę kodu i działa u wszystkich. Jeśli klient bardzo chce inaczej, przerabiamy taką wartość na ustawienie restauracji.

Przy domknięciu klienta przejdź **kartę ustawień na końcu** i zapisz odpowiedzi.

---

## 1. Rezerwacja online na stronie

Gość wybiera dzień, liczbę osób, czas przy stoliku i godzinę, potem podaje imię, telefon i e-mail. Rezerwacja jest **potwierdzona od razu**: nikt z obsługi nie musi jej akceptować. Godzina znika z kalendarza w tej samej sekundzie, także u innych osób, które mają stronę otwartą. Dwie osoby nie zarezerwują tego samego stolika, bo pilnuje tego baza.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Co ile minut są godziny do wyboru | 30 min | ⚙️ 15 / 30 / 60 (`slot_interval_min`) |
| Czas przy stoliku do wyboru | 1,5 / 2 / 2,5 / 3 h | ⚙️ do 8 wariantów, każdy od 30 min do 8 h (`durations_min`) |
| Czas zaznaczony na start | 2 h | ⚙️ (`default_duration_min`) |
| Największa grupa online | 8 osób | ⚙️ 1–50 (`max_party`). Większa grupa idzie przez formularz zapytania (pkt 4) |
| Najpóźniej przed wizytą | 1 h | ⚙️ 0–48 h (`min_lead_min`) |
| Jak daleko naprzód | 60 dni | ⚙️ 1–365 dni (`booking_horizon_days`) |
| Ile aktywnych rezerwacji na jeden numer telefonu | 2 | ⚙️ 1–20 (`max_active_per_phone`). Chroni przed „rezerwuję wszystko na zapas” |
| Godziny otwarcia | z briefu | ⚙️ każdy dzień osobno, w tym „zamknięte” (`opening_hours`) |
| Stoliki | z briefu | ⚙️ oznaczenie, liczba miejsc, „od ilu osób” (żeby para nie zajęła ósemki), wyłączenie stolika |
| Treść zasad (gość musi zaznaczyć, że przeczytał) | szkic z faktycznymi regułami | ⚙️ PL + tłumaczenia EN/DE/UK (`rules_text`, `rules_translations`) |
| Rezerwacje online włączone | tak | ⚙️ wyłącza się całkowicie (`restaurants.active`). Widget podaje wtedy telefon |
| Ochrona przed botami | Cloudflare Turnstile (zwykle niewidoczny, czasem prosi o kliknięcie) | 🔒 |
| Komentarz gościa | do 500 znaków | 🔒 |

Na prezentację: „Gość rezerwuje w 30 sekund, o 23:00 też. Rano macie to w panelu, nikt nie musi oddzwaniać.”

## 2. Mail z potwierdzeniem i plik do kalendarza

Gość od razu dostaje mail: dzień, godzina, liczba osób, adres, przyciski **„Zmień termin”** i **„Odwołaj”**. W załączniku jest plik `.ics`: jedno kliknięcie dodaje wizytę do kalendarza w telefonie. Po zmianie terminu kalendarz **podmienia** wydarzenie zamiast dodawać drugie.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Wygląd maila | kolory i podpis restauracji | ⚙️ `BRAND` w `functions/api/[[path]].js` |
| Nadawca | Gmail restauracji (hasło aplikacji) | docelowo Resend z domeny agencji, wtedy mniej spamu (TODO pkt 2) |
| „Odpowiedz” na mail | trafia do restauracji | ⚙️ |
| Język maila | ten, w którym gość rezerwował | 🔒 |

## 3. Zmiana terminu i odwołanie przez gościa (z linku w mailu)

Gość sam zmienia dzień, godzinę, liczbę osób albo czas przy stoliku. Rezerwacja zostaje ta sama, a gość dostaje nowy mail z nowym plikiem do kalendarza. Odwołanie to jedno kliknięcie, stolik od razu wraca do puli.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Do kiedy można zmienić lub odwołać online | do 2 h przed wizytą | ⚙️ 0–48 h (`guest_cancel_min_before`). Później strona prosi o telefon |
| Ile razy można zmienić jedną rezerwację | **5 razy** | 🔒 (później: „Tę rezerwację zmieniano już kilka razy, zadzwoń”) |
| Link w mailu | jednorazowy, tajny, w bazie tylko jego odcisk | 🔒 |

## 4. Zapytanie o większą grupę i lokal na wyłączność

Grupa większa niż limit online (domyślnie od 9 osób) albo cały lokal: zamiast „napisz maila” gość wypełnia krótki formularz (data, godzina, liczba osób, czego potrzebuje). Restauracja dostaje mail, a „Odpowiedz” trafia prosto do gościa. Gość dostaje potwierdzenie „mamy Twoje zapytanie, to jeszcze nie rezerwacja”. W panelu zapytania mają własną zakładkę ze statusem **nowe / załatwione** i licznikiem nowych.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Formularz włączony | tak, **jeśli jest skrzynka restauracji** (`notify_email`) | ⚙️ (`inquiries`). Bez skrzynki widget podaje telefon |
| Od ilu osób | maks. grupa online + 1 | wynika z `max_party` |
| Największa grupa w zapytaniu | 500 osób | 🔒 |
| Limit zapytań | 3 czekające na odpowiedź z jednego numeru lub maila, 20 na godzinę na restaurację | 🔒 (ochrona przed spamem) |
| Wiadomość gościa | do 1000 znaków | 🔒 |

## 5. „Nie przyszedł” (no-show) i „Przyszli”

System **niczego nie oznacza sam**. Po 15 minutach od godziny rezerwacji blok w kalendarzu i stolik na planie robią się czerwone („Spóźniają się 20 min”), a po stuknięciu są przyciski:
- **„Przyszli”**: czerwone znika, rezerwacja ma „siedzą”. Jeśli przyszli po czasie oczekiwania, gościowi rośnie licznik spóźnień. Można kliknąć już godzinę przed rezerwacją, gdy goście przyszli wcześniej.
- **„Nie przyszli”**: stolik od razu się zwalnia (można posadzić kogoś z ulicy), a gościowi rośnie licznik niestawień.
- **„Dzwonią, że się spóźnią o” 10 / 15 / 30 / 45 min**: stolik czeka dłużej i nie świeci na czerwono.
- **„Goście wyszli”**: stolik jest wolny od tej minuty, także w rezerwacjach online. **„Siedzą dłużej: +30 min”**: przedłuża, a gdy zaraz jest następna rezerwacja, podaje jej godzinę.

Wszystkie mają „Cofnij” na wypadek pomyłki (poza przedłużeniem).

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Po ilu minutach czerwone i przycisk „Nie przyszli” | **15 min** | ⚙️ 0–120 min (`noshow_grace_min`) |
| Jak długo wisi „spóźniają się”, jeśli nikt nic nie kliknie | 3 h od progu | 🔒 |
| „Przyszli” najwcześniej | 1 h przed rezerwacją | 🔒 |

Na prezentację: „Licznik przy nazwisku: Marek K. — 4. wizyta, nie przyszedł 2×. Następnym razem wiecie, czy dzwonić z potwierdzeniem.”

## 6. Rezerwacja telefoniczna i gość z ulicy (walk-in)

W panelu są dwa przyciski:
- **„+ Rezerwacja telefoniczna”**: od razu widać, które godziny są wolne dla danej liczby osób (zajęte przekreślone). Stolik dobiera program albo wybiera się go na planie sali (tablet i komputer: plan po lewej; telefon: plan w oknie). Dla dużej grupy stuka się kilka stolików, które zostaną zsunięte. Po wpisaniu numeru widać, kto dzwoni: ile było wizyt, spóźnień i niestawień oraz notatka. Gdy nie ma miejsca: „Dopisz do oczekujących”. Obsługa wpisuje dzień, godzinę, liczbę osób, imię i telefon. Jeśli wpisze e-mail, gość dostaje to samo potwierdzenie co online.
- **„+ Gość z ulicy”**: stolik zajęty od teraz, wystarczy liczba osób (imię i telefon nieobowiązkowe). Na planie przy wolnym stoliku widać, do której jest wolny.

**Zmiana rezerwacji przez obsługę:** „Zmień stolik” (przesadzenie, w kalendarzu zostaje ślad „przeniesieni z 4 na 7”), „Zmień rezerwację” (dzień, godzina, liczba osób, czas), „Anuluj” i „Przywróć”. Jeśli gość podał e-mail, dostaje wiadomość o zmianie albo anulowaniu (ptaszek przy zapisie), a jeśli nie, panel podpowiada telefon.

**Lista oczekujących (na życzenie, teraz wyłączona w panelu):** gdy nie ma miejsca, dopisujesz imię, telefon i godzinę. Kiedy coś się zwolni, wpis robi się zielony („wolne 19:00”) i jednym przyciskiem zamienia się w rezerwację. Lista znika dzień po.

Dzięki temu kalendarz online wie, że stolik jest zajęty, i nikt go nie zarezerwuje drugi raz.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Obsługa może więcej niż gość online | grupa do 50 osób, czas od 15 min do 8 h, wybór konkretnego stolika, rezerwacja do 12 h wstecz i rok naprzód | 🔒 |
| Czas przy stoliku dla gościa z ulicy | 1 h (do zmiany w formularzu) | 🔒 |
| Plakietka w panelu | „telefon” / „z ulicy” | 🔒 |

## 7. Baza gości: wizyty, spóźnienia, niestawienia

Gość to numer telefonu w danej restauracji. Trzymamy tylko **imię, numer, notatkę i trzy liczniki: wizyty, spóźnienia, niestawienia** (bez e-maila i liczby osób z dawnych wizyt). Liczniki widać przy każdej rezerwacji. Zakładka „Goście” ma wyszukiwanie po imieniu albo fragmencie numeru, rezerwacje z ostatnich 30 dni i nadchodzące oraz notatkę obsługi, np. „lubi stolik przy oknie”. Jest przycisk **„Usuń gościa”** na żądanie RODO: usuwa profil, liczniki i zakończone rezerwacje.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Jak długo trzymamy dane gościa | **12 miesięcy od ostatniej rezerwacji**, potem usuwa się sama | ⚙️ 1–60 mies. (`guest_retention_months`). ⚠️ do potwierdzenia z prawnikiem (TODO, RODO) |
| Jak długo trzymamy same rezerwacje | 30 dni po wizycie | ⚙️ 1–365 dni (`retention_days`) |
| Notatka o gościu | do 500 znaków, bez danych o zdrowiu ponad to, co gość sam powiedział | 🔒 |
| Kiedy wizyta trafia do historii | co godzinę, po zakończeniu rezerwacji | 🔒 |
| Kto może usuwać gości | tylko konto z rolą **właściciel** (`owner`); obsługa (`staff`) dodaje notatki, ale nie usuwa | rolę nadaje agencja (README) |

## 8. Przypomnienie dzień przed

Mail „Jutro u nas: Alticcio, 19:30” z przyciskami **„Potwierdzam, będę”**, zmiany i odwołania. Potwierdzenie widać w panelu przy rezerwacji. Odwołania przychodzą wtedy dzień wcześniej, a nie jako puste krzesło.

**Przypomnienie idzie mailem, nie SMS-em.** SMS to płatny dodatek (ok. 0,10–0,20 zł za sztukę przez bramkę SMS). Dziś go nie ma.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Przypomnienia włączone | **tak** | ⚙️ (`reminders`) |
| Kiedy wychodzą | od 3 do 30 h przed wizytą, tylko między 9:00 a 21:00, czyli zwykle dzień wcześniej | 🔒 |
| Komu | tylko gdy rezerwacja była zrobiona co najmniej 24 h wcześniej (kto rezerwuje na dziś wieczór, nie dostaje przypomnienia godzinę po potwierdzeniu) | 🔒 |
| Jak często system sprawdza | co godzinę (GitHub Actions o :07) | 🔒 |

## 9. Poranny mail do restauracji

Codziennie rano na skrzynkę restauracji: lista dzisiejszych rezerwacji (godzina, osoby, stolik, imię, telefon, komentarz), blokady na dziś i liczba zapytań czekających na odpowiedź. Notatki o gościach **nie idą** mailem, są tylko w panelu.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Poranny mail | **włączony** (działa, gdy jest skrzynka `notify_email`) | ⚙️ panel: zębatka → „Powiadomienia” → „Wyłącz brief” (właściciel) |
| O której | 9:00 | ⚙️ od 5:00 do 14:00 (`digest_hour`) |
| Na jaki adres | `notify_email` restauracji | ⚙️ jeden adres (np. wspólna skrzynka lokalu) |

## 10. Blokady: święta, remont, zamknięta impreza

Zakładka „Blokady” w panelu: cały dzień, kilka dni albo kilka godzin, z powodem (np. „Wigilia”, „zamknięta impreza”). Zablokowane dni są wyszarzone w kalendarzu na stronie. **Istniejących rezerwacji blokada nie rusza.** Panel pokazuje ich listę z telefonami, żeby obdzwonić gości.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Najdłuższa blokada | 366 dni | 🔒 |
| Blokady powtarzane co roku | dodaje się ręcznie co rok | 🔒 (pomysł na później) |

## 11. Języki: polski, angielski, niemiecki, ukraiński

Widget rezerwacji, formularz zapytania, strona zmiany i odwołania oraz wszystkie maile do gościa działają w języku, w którym gość wszedł na stronę. Przypomnienie przychodzi w tym samym języku. Strona restauracji ma wersje `/en/`, `/de/`, `/uk/` z przełącznikiem PL · EN · DE · UA. Panel obsługi jest po polsku.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Języki | PL, EN, DE, UK | 🔒 lista w kodzie. Każdy nowy język to tłumaczenie widgetu, maili i strony |
| Które wersje strony ma restauracja | według briefu (Alticcio: wszystkie 4) | ⚙️ |
| Panel widzi język gościa | plakietka EN / DE / UA | 🔒 |

⚠️ Tłumaczenia stron EN/DE/UK zrobił agent. Przed oddaniem klientowi powinien je przeczytać native speaker.

## 12. „Zarezerwuj” z Google Maps i Instagrama

- **Google:** w wizytówce Google (sekcja „Rezerwacje”) wpisujemy za darmo link `https://<domena>/?ref=google#rezerwacja`.
- **Instagram:** link w bio, `https://<domena>/?ref=instagram#rezerwacja`. Oficjalny przycisk „Zarezerwuj” na profilu IG działa tylko z partnerami Meta (Resy, TableCheck itp.), nie z nami.
- W panelu przy takiej rezerwacji jest plakietka **„z Google” / „z Instagrama”**, więc widać, skąd przychodzą goście.

**Nie obiecujemy** „Reserve with Google” (rezerwacji wewnątrz Map Google). To wymaga oficjalnego partnerstwa z Google.

### Statystyki: skąd przychodzą goście

Zakładka „Statystyki” w panelu pokazuje, ile rezerwacji przyszło z każdego źródła: **Google, Instagram, Facebook, strona, telefon, z ulicy** oraz własne dopiski, np. `?ref=ulotka` z kodu QR na ulotce. Przy każdym źródle są liczba rezerwacji i procent, a po kliknięciu okno z opisem, co to źródło znaczy, liczbą gości, niestawień i odwołań. Nad listą podsumowanie w czterech liczbach.

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Okresy | ostatnie 7 / 30 dni, ten miesiąc, poprzedni miesiąc, ten rok, najbliższe 30 dni | 🔒 |
| Liczone według | dnia wizyty, bez odwołanych (odwołania osobno) | 🔒 |
| Jak długo trzymamy statystyki | **bez limitu**: same liczby, bez danych osobowych. Rezerwacje i tak znikają po 30 dniach | 🔒 |
| Skąd „Google” | link z wizytówki (*Rezerwacje* i *Witryna*) z `?ref=google`. Strona pamięta źródło do zamknięcia karty | ⚙️ dopiski ustawiamy w linkach |
| Czego nie wiemy | ktoś wpisał adres ręcznie albo przyszedł z wyszukiwarki bez naszego linku → „Strona” | — |

Na prezentację: „Po miesiącu widzicie czarno na białym, czy Instagram coś daje, czy goście i tak dzwonią.”

## 13. Panel obsługi

Na telefonie i komputerze, logowanie e-mailem i hasłem.
- **Rezerwacje:** kalendarz dnia (godziny z góry na dół, rezerwacje jako bloki) albo tygodnia, licznik „X rezerwacji · Y osób · nie przyszło”, odświeżanie na żywo. Stuknięcie w blok: szczegóły i przyciski, w puste miejsce: nowa rezerwacja na tę godzinę.
- **Sala:** na tablecie i komputerze cały czas po lewej, na telefonie w „Rezerwacje” → „Sala”. Kilka sal albo pięter przełącza się strzałkami (nazwę sali wpisuje się przy stoliku w ustawieniach).
- **Zapytania:** z licznikiem nowych.
- **Goście:** wyszukiwanie, liczniki, notatki.
- **Blokady:** dodaje i usuwa każdy z obsługi.
- **Ustawienia (tylko właściciel; obsługa widzi w tej zakładce jedno: ile minut przed rezerwacją stolik robi się żółty):** rezerwacje online jednym przełącznikiem, godziny otwarcia każdego dnia (także „zamknięte”), stoliki (dodanie, liczba miejsc, „od ilu osób”, wyłączenie; bez usuwania), zasady (największa grupa online, czasy przy stoliku, wyprzedzenie, jak daleko naprzód, limit na numer, termin odwołania z maila, próg „nie przyszedł”, przypomnienia, poranny mail i jego godzina, skrzynka restauracji, treść zasad PL/EN/DE/UK).

Nowa rezerwacja pojawia się w panelu bez odświeżania strony.

**Aplikacja na ekranie głównym i powiadomienia:** panel można dodać do ekranu głównego telefonu (ikona, pełny ekran, bez sklepu z aplikacjami). Zębatka → „Powiadomienia”: „Włącz powiadomienia na tym telefonie” / „Wyłącz”. Wylogowanie zdejmuje telefon z listy powiadomień, a kolejne logowanie przywraca go (jeśli zgoda w przeglądarce została).

| Właściwość | Domyślnie | Zmiana |
|---|---|---|
| Liczba kont obsługi | bez limitu (każde konto przypisane do jednej restauracji) | zakładamy w Supabase |
| Role | `owner` (właściciel: ustawienia, usuwanie gości) i `staff` (rezerwacje, goście bez usuwania, blokady, próg żółtego stolika). Istniejące konta = owner, nowe = staff. Egzekwuje baza, nie tylko ukrycie w panelu | ⚙️ kolumna `staff.role`, zmiana w SQL Editor (README) |
| Każda restauracja widzi tylko swoje dane | tak (sprawdzone testami) | 🔒 |
| Zmiana godzin, stolików i zasad przez samą restaurację | tak, właściciel w zakładce „Ustawienia”. Baza nie przepuści: największej grupy online większej niż największy włączony stolik ani zmiany, która unieważniłaby przyszłą potwierdzoną rezerwację (pokazuje, które rezerwacje trzeba najpierw przenieść) | ⚙️ |
| Wyłączenie rezerwacji online | przełącznik w „Ustawieniach” (`restaurants.active`); gość widzi „Rezerwacje online są chwilowo wyłączone. Zadzwoń…” z telefonem w pl/en/de/uk, obsługa dalej wpisuje rezerwacje telefoniczne | ⚙️ |
| Czego właściciel w panelu nie zmienia | co ile minut są godziny (`slot_interval_min`), strefa czasowa, retencja danych, włączenie formularza zapytań, godziny na samej stronie (tabela i JSON-LD) | agencja, SQL |
| Powiadomienie na telefon: nowa rezerwacja online, zmiana i odwołanie przez gościa, nowe zapytanie | tak, gdy agencja ustawi klucze VAPID (README). Każdy z obsługi (owner i staff) włącza je sam na swoim telefonie jednym przyciskiem u góry panelu. Treść bez danych gościa: „Nowa rezerwacja” + „sob 14.12, 19:00, 4 os.”, „Nowe zapytanie o grupę” + „15 os. na 20.12”. Informacyjne, rezerwacji nikt nie akceptuje. Android: od razu w przeglądarce; iPhone: po „Dodaj do ekranu początkowego”, iOS 16.4+ | ⚙️ zmienne `VAPID_*` w Cloudflare |
| Plan sali z góry (wersja demo) | tak, po lewej stronie panelu (telefon: „Rezerwacje” → „Sala”). Stoliki jako okrągłe, kwadratowe albo prostokątne, kolor i ikona wg stanu (wolny, zarezerwowany, spóźnia się, są na miejscu), legenda, godzina do podglądu. Stuknięcie w stolik pokazuje jego rezerwacje na dany dzień z przyciskami, „Posadź teraz” i nową rezerwację. Na tym samym planie wybiera się stolik do rezerwacji. Właściciel ustawia układ sam: „Edytuj układ” (przeciąganie, kształt, obrót co 45°). Do czasu ustawienia stoliki są rozłożone automatycznie w siatce | ⚙️ migracja 0009; prawdziwy układ po szkicu sali od klienta |

---

## Czego NIE ma (żeby nie obiecać za dużo)

- SMS-ów (przypomnienia są mailem). Płatny dodatek do dorobienia.
- Powiadomień o tym, co robi sama obsługa (push jest tylko o tym, co zrobił gość: rezerwacja online, zmiana, odwołanie, zapytanie). Panel nie działa offline: to aplikacja z ekranu głównego, ale bez zapisywania danych gości w telefonie.
- Zadatków i przedpłat za rezerwację.
- „Reserve with Google” i natywnego przycisku na Instagramie.

---

## Karta ustawień klienta (wypełnić przy domknięciu)

Skopiuj do `brief.md` klienta i wpisz odpowiedzi. Puste pole = zostaje domyślne.

```
Restauracja: ____________
Skrzynka na zapytania i poranny mail (notify_email): ____________
Poranny mail:                    [x] tak (domyślnie)  [ ] nie      godzina: 9:00
Przypomnienie dzień przed:       [x] tak (domyślnie)  [ ] nie
Formularz zapytań o grupy:       [x] tak (domyślnie)  [ ] nie
Największa grupa online:         8
Czasy przy stoliku:              1,5 / 2 / 2,5 / 3 h   (start: 2 h)
Co ile minut godziny:            30
Najpóźniej przed wizytą:         1 h
Jak daleko naprzód:              60 dni
Aktywne rezerwacje na numer:     2
Zmiana/odwołanie online do:      2 h przed wizytą
„Nie przyszedł” po:              15 min
Dane gościa:                     12 mies.   (rezerwacje: 30 dni)
Języki strony:                   PL / EN / DE / UK
Stoliki (oznaczenie, miejsca, od ilu osób): ____________
Godziny otwarcia: ____________
Zasady rezerwacji (tekst): ____________
Konta obsługi (e-maile): ____________
Kolor akcentu i podpis w mailach: ____________
```

Sztuczny ruch do pokazu panelu: `supabase/demo_tlok.sql`, usuwanie: `supabase/demo_tlok_usun.sql`.
