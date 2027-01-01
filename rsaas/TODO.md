# RSaaS — do zrobienia

Kolejność = priorytet. Przy każdym punkcie: po co, zakres, co trzeba ustalić.

## Domknięcie restauracji: co musimy mieć (najpierw Alticcio)

**Krótka lista dla Alticcio z podziałem, kto co robi: [PRZED-STARTEM.md](PRZED-STARTEM.md).**

Zanim wejdą dane prawdziwych gości:
- [ ] **Umowa powierzenia danych** podpisana: restauracja (administrator) ↔ agencja (przetwarza w jej imieniu), z listą podprzetwarzających: Supabase, Cloudflare, Resend, GitHub. Wzór sprawdzony przez prawnika. Szczegóły: „RODO: do konsultacji” w pkt 0.
- **Supabase: zostajemy na Free** (decyzja 1.01.2027), dopóki mieścimy się w limitach. Baza 16 MB z 500 MB. Usypianie po 7 dniach małego ruchu nam nie grozi, dopóki działa codzienny ping i kopia (`rsaas-backup.yml`). Pro, gdy Jarvis ostrzeże o limicie
- [ ] Żadnych danych kart płatniczych w bazie (regulamin Supabase zabrania bez pisemnej zgody); płatności online tylko przez operatora

## Migracja 0015: wdrożona 1.01.2027, 13 plików testów SQL na produkcji bez błędu

Rezerwacje w tej samej chwili, podwójny „Zapisz”, blokada kontra zapis, gość już siedzi, token z innej restauracji. `api.js` podaje `p_slug`, więc przy nowym projekcie Supabase migracja idzie przed kodem.

## Panel 2.0 (30.12.2026): wdrożone, zostaje próba na prawdziwym telefonie

Ustalenia z rozmowy: kalendarz w stylu Notion Calendar, SMS-y w przyszłości (na razie maile), o gościu trzymamy tylko imię, numer, notatkę i liczniki, 12 miesięcy.

- [x] Podział ekranu (sala po lewej), kalendarz dnia i tygodnia, zmiana / przesadzanie / przywracanie, „wyszli”, „siedzą dłużej”, „spóźnią się”, łączenie stolików, sale, oczekujący, kto dzwoni, maile o zmianie i anulowaniu, push o odwołaniu i zmianie, „Potwierdzam, będę”
- [x] Migracja `0010_panel.sql` uruchomiona na projekcie RSaaS 30.12.2026, wszystkie 8 plików testów SQL przechodzi
- [x] Migracja `0011_moved_back.sql` uruchomiona 30.12.2026: „Cofnij” po przesadzeniu kasuje ślad „przeniesieni z…”
- [x] Polityka prywatności w 4 językach (12 mies., bez e-maila w profilu, licznik spóźnień)
- [ ] Sprawdzić na prawdziwym telefonie i tablecie: przesadzenie, mail o anulowaniu, push po odwołaniu przez gościa
- [ ] Później: przypomnienia i potwierdzenia SMS-em (płatne)

## Zamówienia jedzenia: baza i serwer wdrożone (1.01.2027), wyłączone u wszystkich

Odbiór i dowóz na dziś, płatność na miejscu. Migracja `0012_orders.sql`, serwer `server/order-handler.js` (`POST /api/order`, `POST /api/order-cancel`), testy `tests/order.test.mjs` i `supabase/tests/orders_0012_test.sql`. Domyślnie wyłączone dla każdej restauracji.

Przed włączeniem (`enabled = true`) u restauracji:
- [ ] Potwierdzony cennik, godziny, strefa, minimum i koszt dowozu
- [ ] Ustalony sposób przyjmowania zamówień (bez niego status zostaje na „new”)
- [ ] Da się wstrzymać zamówienia i oznaczyć pozycję jako „brak”
- [ ] Wyznaczona osoba pilnuje zamówień
- [ ] Prawdziwy `notify_email`, mail testowy nie wpada do spamu, push działa
- [ ] Polityka prywatności, regulamin, umowa powierzenia, alergeny i treść przycisku zamówienia (obowiązek zapłaty) sprawdzone przez prawnika
- [ ] Turnstile i limit WAF na `/api/*`
- [x] Kopia bazy i migracja 0012 na produkcji, test `orders_0012_test.sql` bez błędu (1.01.2027)
- [ ] Test izolacji dwóch restauracji (pkt 3 niżej)

## 0. Rozbudowa z 28.11.2026: kod gotowy, czeka na wdrożenie

Ustalenia z rozmowy: status „oczekuje” tylko dla zapytań grupowych (reszta potwierdzona od razu), „nie przyszedł” klika obsługa (system tylko podświetla po 15 min), zapytanie grupowe od progu = maks. grupa online + 1.

- [x] Migracja `0004_features.sql` + `supabase/tests/features_test.sql` (blokady, statusy, źródła, języki, goście, zapytania, przypomnienia, izolacja A/B)
- [x] Panel: zakładki Rezerwacje / Zapytania / Goście / Blokady; „+ Rezerwacja telefoniczna”, „+ Gość z ulicy”, „Nie przyszedł” po 15 min z „Cofnij”, licznik wizyt i niestawień, notatka o gościu
- [x] Zmiana terminu przez gościa z linku w mailu (`/odwolaj/?zmien#token`), nowy mail z .ics
- [x] Formularz zapytania: grupa ponad limit online i lokal na wyłączność (mail do restauracji z Reply-To gościa, potwierdzenie dla gościa)
- [x] Baza gości z historią wizyt, usuwana po 24 mies. od ostatniej wizyty; usuwanie gościa w panelu
- [x] Plik .ics w potwierdzeniu i po zmianie (usunięty 1.01.2027, decyzja Nikodema), przypomnienie dzień przed, poranny mail (`/api/cron` + `.github/workflows/rsaas-cron.yml`)
- [x] Linki ze źródłem `?ref=google` / `?ref=instagram`, opis w README („Przycisk Zarezerwuj…”)
- [x] Widget, zapytanie, strona zmiany/odwołania i maile po polsku, angielsku i niemiecku; Alticcio: `en/`, `de/`, przełącznik języka, hreflang
- [x] Wysyłka przez Resend gotowa w kodzie (`server/mailer.js`), Gmail SMTP zostaje jako zapas
- [x] Ukraiński (UK): widget, maile, strona zmiany/odwołania, Alticcio `uk/` z fontami z cyrylicą, przełącznik PL · EN · DE · UA
- [x] „Przyszli” w panelu (zdejmuje żółte „spóźnia się”, blokuje omyłkowe „nie przyszedł”)
- [x] Poranny mail domyślnie włączony (wychodzi, gdy restauracja ma `notify_email`)
- [x] `FUNKCJE.md`: wszystkie funkcje z wartościami domyślnymi + karta ustawień do domknięcia klienta
- [x] `supabase/demo_tlok.sql` / `demo_tlok_usun.sql`: sztuczny ruch do pokazu panelu

**Wdrożenie (każdy krok po zgodzie):**
- [x] **Wdrożone 28.11:** 0004 + `new_restaurant.sql` na Supabase, push (`5b1948a`), `CRON_SECRET` w Cloudflare, `RSAAS_CRON_SECRET` i `RSAAS_SITES` w GitHubie; `/api/cron` na żywo → `ok`, poranny mail wysłany. Alticcio `notify_email` = skrzynka testowa agencji (do podmiany na adres klienta).
- [x] **Statystyki (0005), 28.11:** uruchomione w SQL Editor `migrations/0005_stats.sql` (opcjonalnie `tests/stats_test.sql`), potem push kodu panelu. Wizytówka Google Alticcio: pole *Witryna* = `https://<domena>/?ref=google` (po podpięciu domeny).
- [x] **10.12: zrobione (migracja + test OK, push panelu).** Uruchomić `migrations/0006_fixes.sql` w SQL Editor + `tests/fixes_0006_test.sql` (poprawki z przeglądu: blokady z kilku kawałków, odwołanie po zakończeniu). Potem push panelu (prettyPhone).
- [ ] Testy SQL na produkcji: zrobione 1.01.2027. Rezerwacja, zmiana terminu i odwołanie z maila: sprawdzone na telefonie 1.01. Zostaje reszta listy „Sprawdzenie po wdrożeniu” z README: rezerwacja testowa w PL/EN/DE/UK, zmiana terminu z maila, zapytanie o grupę, panel („Przyszli”, „Nie przyszedł”, blokady).
- [ ] Opcjonalnie do pokazu: `demo_tlok.sql` w SQL Editor, sprzątanie `demo_tlok_usun.sql`
- [ ] Cloudflare (Alticcio): WAF rate limiting na `/api/*` zamiast samego `/api/reserve`
- [x] **Odporność na „złośliwego użytkownika” (29.11): wypchnięte w `b0962a8`.** Bez migracji SQL (baza już pilnowała zakresów, długości i duplikatów). Zmiany: `server/http.js` (czyszczenie imienia i tekstów), `server/reserve-handler.js`, `server/api.js` (limit 8 KB dla zapytań), `client/phone.js` (numer z `48…` i niewidzialne znaki z kopiowania). `build.sh` Alticcio kopiuje je przy buildzie, więc wystarczy push. Testy: `node --test rsaas/tests/*.test.mjs`.
- [x] GitHub Actions → *RSaaS cron* → *Run workflow*: zielony przebieg (28.11)

**Przegląd bezpieczeństwa (Sonnet, 28.11):** bez krytycznych. Poprawione: limit 5 zmian terminu na rezerwację, limit zapytań (3 na numer lub e-mail, 20/h na restaurację), mail do gościa nie cytuje jego wiadomości, usunięcie gościa kasuje też zakończone rezerwacje i zapytania, a zmiana terminu nie odtwarza profilu, cudzy numer nie podmienia danych stałego gościa, bezpiecznik czasu w `get_available_slots`, przypomnienia w paczkach po 10 równolegle, ponowienie nieudanego potwierdzenia z panelu, notatki o gościach nie idą mailem, logi bez treści błędów bazy. Zostało (kosmetyka):
- [x] Dzień zasłonięty dwiema sąsiednimi blokadami nie jest wyszarzony w kalendarzu (gość widzi „brak wolnych godzin”) — `private.closed_dates` sprawdza tylko pojedynczą blokadę. (kod gotowy 9.12, migracja 0006 do uruchomienia w SQL Editor)
- [x] Rezerwacja odwołana przez obsługę już po jej zakończeniu zostaje policzona jako wizyta (`record_visits` mogło ją zapisać wcześniej). (kod gotowy 9.12, migracja 0006 do uruchomienia w SQL Editor)
- [x] Panel: zagraniczne numery bez spacji (`+380671234567`), `prettyPhone` grupuje tylko polskie. (kod gotowy 9.12, `prettyPhone` w `client/phone.js` + test; trafi na żywo z pushem panelu)

**Treści do przejrzenia przez człowieka:**
- [ ] `en/`, `de/` i `uk/` strony Alticcio: przeczytać native speakerem (tłumaczył agent). Niepewne miejsca: nazwy napojów, „Karte” w nawigacji, „Booking”; UK: opisy aperitivo, „тратторія з клейонкою в клітинку”, „понад десятка регіонів”.
- [ ] `en/privacy.html`, `de/privacy.html`, `uk/privacy.html`: tłumaczenie robocze, nie sprawdzone prawnie (wiążąca jest wersja polska).
- [ ] Teksty widgetu i maili po ukraińsku (`client/i18n.js`, słownik `uk`): do przeczytania przez native speakera.
- [ ] Zasady rezerwacji EN/DE/UK w `new_restaurant.sql` (`rules_translations`): potwierdzić z klientem razem z polskimi.

**RODO: do konsultacji z kimś, kto się na tym zna** (przed oddaniem bazy gości prawdziwej restauracji):
- czy prawnie uzasadniony interes wystarcza jako podstawa historii wizyt i licznika niestawień, czy potrzebna zgoda,
- czy 12 miesięcy to obronny okres przechowywania (od 0010: `settings.guest_retention_months = 12`, usuwa `pg_cron` o 03:17 UTC),
- treść klauzuli „Historia wizyt” w `privacy.html` i obowiązek informacyjny przy rezerwacji telefonicznej i walk-inie (gość nie widzi wtedy strony),
- ~~notatki o gościu a alergie~~ **Decyzja 10.12:** w notatce o gościu żadnych danych o zdrowiu (panel ma podpowiedź, privacy w 4 językach poprawione). Alergia tylko w komentarzu do jednej rezerwacji, usuwanym po `retention_days` (30). Do potwierdzenia z prawnikiem, czy sam komentarz z alergią wymaga dodatkowej klauzuli,
- umowa powierzenia: agencja ↔ restauracja (my przetwarzamy dane gości w ich imieniu).
- rejestr czynności przetwarzania i lista podprzetwarzających (Supabase, Cloudflare, Resend, GitHub) do załącznika umowy powierzenia,
- kto ma dostęp: konta obsługi imienne, usuwanie kont po odejściu pracownika (dziś przez nas w SQL), role owner/staff.

**Zasady sprzedaży (feedback 10.12):**
- W ofercie zawsze dwie osobne sekcje: „Działa dziś” i „Plan rozwoju (bez terminu i gwarancji)”. Nic z planu nie sprzedajemy jako dostępne.
- Powiadomienia opisujemy z warunkami: iPhone tylko po dodaniu panelu do ekranu początkowego (iOS 16.4+) i zgodzie na każdym telefonie; dostarczenie zależy od telefonu i systemu, panel jest źródłem prawdy.
- Prośba o opinię Google idzie do każdego gościa po wizycie, bez pytania o zadowolenie i bez odsiewania (zgodne z `templates/automations/opinie-google`).

## 1. Restauracja sama zmienia godziny, stoliki i zasady (kod gotowy 9.12, czeka na wdrożenie)

**Zrobione:** zakładka „Ustawienia” w panelu (tylko rola `owner`), migracja `0007_settings.sql`, test `supabase/tests/settings_0007_test.sql`, walidacja `client/settings-validate.js` + `tests/settings.test.mjs`. Rola `staff.role` (`owner` / `staff`): ustawienia i usuwanie gości tylko owner, blokady dalej każdy z obsługi. Przełącznik rezerwacji online używa istniejącego `restaurants.active` (widget i komunikaty pl/en/de/uk już były).

- [x] **10.12: zrobione (migracja + test OK, push panelu).** Wdrożenie: `0007_settings.sql` + `settings_0007_test.sql` w SQL Editor (po 0006), potem push panelu. Kolejność ważna: panel bez 0007 nie zna ról i ukryje „Ustawienia” i „Usuń gościa”.
- [x] **Zrobione 10.12** (`rsaas/client/hours.js`, z `get_public_config`, bez migracji; godziny w HTML zostają jako zapas; wiersz „otwarte teraz” też z bazy): godziny na stronie (tabela i JSON-LD) wczytywane z bazy, bo dziś są w dwóch miejscach i zmiana godzin w panelu nie zmienia tekstu na stronie (patrz „Przy okazji” niżej).
- [ ] Nie ma w panelu (świadomie, bo spoza zakresu): `slot_interval_min`, `timezone`, `retention_days`, `guest_retention_months`, `inquiries`, zmiana oznaczenia stolika, zarządzanie kontami obsługi i rolami (nadaje agencja w SQL, README).
- [ ] Panel Alticcio ma CSS „Ustawienia” w `panel/index.html`; kolejne restauracje kopiują ten plik.
- Znane, bardzo wąskie okno: rezerwacja zapisywana w tej samej milisekundzie, w której właściciel wyłącza stolik, może zdążyć przed wyłączeniem.

**Pierwotny zakres (zrobiony poza punktem „Przy okazji”):** ten sam panel dostaje zakładkę „Ustawienia”, a uprawnienia działają tak jak przy rezerwacjach, czyli obsługa widzi i zmienia tylko swoją restaurację.

**Zakres:**
- **Godziny otwarcia:** każdy dzień tygodnia, w tym „zamknięte”.
- **Stoliki:** dodawanie, zmiana liczby miejsc i „od ilu osób”, wyłączanie stolika. Usuwania nie ma, bo stolik mógł mieć rezerwacje.
- **Zasady:** maks. grupa online, czasy przy stoliku, wyprzedzenie, horyzont, limit na numer, treść zasad (PL/EN/DE), termin odwołania z maila, próg „nie przyszedł”, przypomnienia, poranny mail i jego godzina, skrzynka `notify_email`.
- **Wyłączenie rezerwacji online** jednym przyciskiem, np. na remont albo zamkniętą imprezę.
- **Kontrola poprawności w bazie:** największy stolik musi mieć co najmniej tyle miejsc, ile wynosi maks. grupa, a zmiana nie może unieważnić przyszłych rezerwacji.
- ~~Dni wyjątkowe~~ — zrobione jako „Blokady” (pkt 0).
- **Przy okazji:** godziny na stronie (tabela i JSON-LD) wczytywane z bazy. Znika wtedy problem „godziny w dwóch miejscach”.

**Ustalone:** ustawienia (oprócz progu żółtego stolika, 0014) i usuwanie gości tylko `owner`, blokady każdy z obsługi.

## 2. Maile nie w spamie — kod gotowy, czeka na domenę

**Dlaczego dziś trafiają do spamu:** maile wychodzą ze zwykłego `@gmail.com` restauracji. Problemem jest świeże konto bez historii, które nagle wysyła automatyczne maile z linkami. Przy przypomnieniach i porannych mailach będzie ich więcej, więc to teraz ważniejsze.

**Rozwiązanie:** Resend z **domeny agencji** (plan darmowy 3000 maili/mies.). Kod jest gotowy (`server/mailer.js`): wystarczy w Cloudflare Pages ustawić `RESEND_API_KEY`, `MAIL_FROM` (np. `rezerwacje@<domena-agencji>.pl`) i `REPLY_TO` (skrzynka restauracji) — mają pierwszeństwo przed `SMTP_*`.
- W DNS domeny agencji raz SPF, DKIM i DMARC (Resend podaje rekordy). Działa dla wszystkich restauracji.
- Resend ma umowę powierzenia danych (RODO), czego zwykły Gmail nie ma → potem poprawić `privacy.html` („wysyłamy przez Resend”).
- Ten sam serwis może wysyłać maile Supabase Auth (reset hasła).

**Do ustalenia:** domena agencji, której użyjemy. Potrzebny jest dostęp do jej DNS (zmiana DNS = po zgodzie).

**Decyzja 10.12:** zamiast (albo obok) domeny agencji — maile z domeny samej restauracji, ta sama, którą kupujemy pod stronę, np. `rezerwacje@alticcio.pl`. W Resend: Domains → dodaj `alticcio.pl` → 3 rekordy DNS (SPF, DKIM, opcjonalnie DMARC) w Cloudflare → `MAIL_FROM=rezerwacje@alticcio.pl`, `REPLY_TO` = skrzynka restauracji. Skrzynka do odbioru nie jest potrzebna (odpowiedzi idą na `REPLY_TO`). Jedno konto Resend, każda restauracja/gabinet ze swoją domeną (darmowy plan: 1 domena, potem Pro). Robimy przy domknięciu Alticcio (połowa stycznia).

## 3. Druga restauracja: test na produkcji (OBOWIĄZKOWY po domknięciu Alticcio)

**Kiedy:** gdy Alticcio jest zamknięte (prawdziwa sala, domena, klient działa) i wdrażamy drugą restaurację — przed oddaniem jej klientowi.

**Co to znaczy:** cały system jest zbudowany tak, żeby restauracje się nie widziały. Sprawdzają to testy w bazie z dwiema restauracjami testowymi (`booking_test.sql` sekcja 10, cały `features_test.sql`). Na produkcji przy dodawaniu drugiej restauracji trzeba raz, ręcznie, sprawdzić na żywo:
- rezerwacja w B nie zajmuje godziny w A, i odwrotnie; blokada w A nie zamyka B,
- panel A nie pokazuje rezerwacji, gości, zapytań ani blokad B, a konto obsługi B nie wejdzie do panelu A,
- gość z tym samym numerem w A i B to dwa osobne profile (licznik niestawień A nie widać w B),
- mail z B (potwierdzenie, przypomnienie, zapytanie) ma nazwę, adres i kolory B, a linki prowadzą na stronę B,
- `/api/cron` B wysyła przypomnienia tylko gościom B,
- realtime: zmiana w B nie odświeża kalendarza A.

To jednorazowa kontrola, ok. 20 minut przy wdrożeniu drugiego klienta.

## Powiadomienia na telefon obsługi (PWA + Web Push): kod gotowy 9.12, czeka na wdrożenie

- [x] Decyzja: PWA + Web Push (bez ntfy i bez osobnej aplikacji).
- **Zrobione:** panel jako aplikacja (`panel/manifest.webmanifest`, ikony, `panel/sw.js` bez cache i bez `fetch`, tylko push i kliknięcie → właściwa zakładka), pasek „Włącz powiadomienia na tym telefonie” / „Wyłącz” (`client/panel-push.js`; instrukcja dla iPhone'a, gdy `PushManager` niedostępny poza trybem aplikacji), migracja `0008_push.sql` (tabela `push_subscriptions`, RLS, `staff_push_subscribe` / `staff_push_unsubscribe`, `push_targets` / `push_report` dla serwera, kaskada przy odebraniu dostępu), wysyłka na samym WebCrypto bez bibliotek (`server/webpush.js`: RFC 8291 + 8188 + VAPID RFC 8292, test wektora z RFC), wyzwalanie po rezerwacji online i zapytaniu przez `context.waitUntil`, `POST /api/push-config` (klucz publiczny dla panelu), `scripts/vapid-keys.mjs`. Testy: `tests/push.test.mjs`, `supabase/tests/push_0008_test.sql`.
- [x] **10.12: zrobione (migracja + test OK, push panelu).** Wdrożenie: wygeneruj klucze (`node rsaas/scripts/vapid-keys.mjs`), ustaw `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (Secret), `VAPID_SUBJECT` w Pages (Production i Preview), uruchom `0008_push.sql` + `push_0008_test.sql` (po 0007), potem push kodu. Kolejność ważna: panel bez 0008 pokaże przycisk, ale włączenie zakończy się błędem.
- [x] **10.12: zrobione (migracja + test OK, push panelu).** **Plan sali (0009):** po 0008 uruchom w SQL Editor `migrations/0009_floor_plan.sql`, potem `tests/floor_plan_0009_test.sql` (`WSZYSTKIE TESTY OK`). Dopiero potem push panelu: bez 0009 plan pokaże się z siatką automatyczną, ale „Zapisz” w edycji układu zakończy się błędem, a panel (`staff_config`) nadal działa.
- [x] **10.12: powiadomienia działają na telefonie (potwierdzone przez użytkownika).** Test na prawdziwych telefonach (nie dało się lokalnie): Android Chrome i iPhone (iOS 16.4+, z ikony na ekranie głównym): włączenie, rezerwacja testowa, zapytanie testowe, kliknięcie w powiadomienie (otwarcie właściwej zakładki), wyłączenie, wylogowanie.
- [x] (sprawdzone 10.12: no-cache) Do sprawdzenia po wdrożeniu: że `/panel/sw.js` dostaje `Cache-Control: no-cache` (reguła `! Cache-Control` w `_headers`; przy kłopocie zostaje `no-store` z reguły `/panel/*`, co też działa).
- Znane ograniczenia: powiadomienie tylko o nowej rezerwacji online i zapytaniu (nie o telefonicznych, odwołaniach, zmianach); zmiana pary VAPID wyłącza istniejące urządzenia (obsługa klika „Włącz” jeszcze raz); subskrypcje nieaktywne miesiącami nie są sprzątane (kasuje je dopiero 404/410 przy wysyłce); max 10 telefonów na osobę.

## Przebudowa panelu (rozmowa 30.12.2026)

**Zrobione 30.12 (bez migracji):** okna na środku ekranu (rezerwacja telefoniczna, gość z ulicy, stoliki, zasady, źródła w statystykach), wolne i zajęte godziny przy rezerwacji telefonicznej, blokady jako „cały dzień”, zasady i maile w 5 grupach zdaniami, statystyki w czterech liczbach.

**Plan, czeka na akceptację:**
- [ ] A. Tablet i laptop: po lewej stan sali, po prawej rezerwacje. Kilka sal ze strzałkami (migracja: sala przy stoliku). Przy rezerwacji telefonicznej stolik wybiera się na tej mapie.
- [ ] B. Kalendarz dnia zamiast listy, przełącznik Dzień / Tydzień.
- [ ] C. Zmiana rezerwacji przez obsługę: stolik, godzina, liczba osób; ślad „przeniesieni z 4 na 7” (migracja).
- [ ] D. „Goście wyszli” (stolik wolny wcześniej) i „siedzą dłużej” (migracja).
- [ ] E. Licznik spóźnień z „Przyszli” (migracja), decyzja o zakresie danych gości.
- [ ] F. „Potwierdzam, będę” w mailu z przypomnieniem; SMS tylko dla rezerwacji bez maila (płatne, do decyzji).

**Luki znalezione w symulacji wieczoru (sprawdzone w kodzie):**
- Rezerwacji nie da się poprawić w panelu, tylko anulować i wpisać od nowa. Anulowanej przez pomyłkę nie da się przywrócić.
- Anulowanie przez obsługę nie wysyła gościowi maila.
- Gość wyszedł wcześniej: stolik zostaje zajęty do końca rezerwacji.
- Grupa większa niż największy stolik: nie da się połączyć stolików.
- Gość z ulicy: formularz nie mówi, do której stolik jest wolny.
- Rezerwacja telefoniczna: po wpisaniu numeru nie widać, że to stały gość albo ktoś, kto nie przychodził.
- Odwołanie i zmiana terminu przez gościa nie dają powiadomienia na telefon.
- Gość dzwoni, że się spóźni: nie ma gdzie tego zaznaczyć.
- Brak listy oczekujących na pełny wieczór.

## Pomysł: plan sali (widok z góry) i wirtualny spacer

Rozmowa z 28.11.
- **Plan sali w panelu — jest wersja demo (kod gotowy, czeka na migrację 0009 i szkic sali od klienta).** Stoliki mają pozycję (% sali), kształt (okrągły / kwadratowy / prostokątny) i obrót (co 45°). Panel → „Rezerwacje” → przełącznik „Lista / Sala”: sala z góry, kolor i ikona wg stanu (wolny, zarezerwowany, spóźnia się, są na miejscu), godzina do podglądu, stuknięcie w stolik pokazuje jego rezerwacje z przyciskami z listy, „+ Gość z ulicy” ma wybór stolika na planie. Właściciel: „Edytuj układ” (przeciąganie palcem, kształt, obrót, jeden zapis). Stoliki bez pozycji panel układa sam w siatce. Pliki: `client/floor-plan.js`, `client/panel-floor.js`, `migrations/0009_floor_plan.sql`, testy `tests/floor-plan.test.mjs`, `supabase/tests/floor_plan_0009_test.sql`.
  - [ ] Od klienta: zdjęcie sali, szkic z wymiarami i numery stolików — wtedy ustawiamy prawdziwy układ w „Edytuj układ”, kształty i obroty, i ewentualnie poprawiamy proporcje sali (teraz 4:3).
  - [ ] Opcjonalnie: strzałki klawiatury w trybie edycji są (1% / Shift 5%); brak „cofnij” pojedynczego ruchu (jest „Anuluj” całości).
- **Wybór stolika przez gościa na stronie:** dopiero po planie w panelu, jeśli klient chce. Wymaga dodatkowych reguł (np. „przy oknie” jako życzenie, nie gwarancja).
- **Wirtualny spacer 360°:** osobno od rezerwacji. Panorama na stronie (np. Pannellum, darmowe) albo zdjęcia 360 w wizytówce Google. Klikalne stoliki w panoramie to dużo pracy przy małym zysku.

## Pakiet premium „Powroty gości” (po domknięciu Alticcio)

Pomysł z 29.11.2026, z rolki o automatyzacji dla restauracji (raport: `reels/raporty/2026-11-29-restauracja-qr-lojalnosc.md`). Płatny dodatek do abonamentu RSaaS, nie część podstawy. **Nie zaczynać przed domknięciem Alticcio i RODO z pkt 0** — zgody marketingowe dokładają osobną warstwę prawną.

Połowa fundamentu już jest: baza gości z historią wizyt (numer telefonu), źródła `?ref=` (QR na stole = `?ref=stolik`), `/api/cron` (przypomnienia, poranny mail).

**Etap 1: mailem, prawie bez kosztów**
- [ ] Zgoda marketingowa: osobny, **niezaznaczony** checkbox w widgecie i przy QR, rejestr zgód (kiedy, skąd, treść zgody), wypis jednym kliknięciem z każdego maila. Rabat nie może zależeć od zgody.
- [ ] QR na stole → krótki formularz (imię, telefon/e-mail, zgoda; urodziny opcjonalnie) → kod na przystawkę ważny 14 dni, realizacja w panelu („Kod użyty”).
- [ ] Prośba o opinię Google ~2 h po zakończonej wizycie (z historii wizyt), do KAŻDEGO gościa, bez pytania o zadowolenie (zakaz odsiewania wg zasad Google). Spójne z produktem Opinie Google (`templates/automations/`) — nie dublować.
- [ ] „Dawno Cię nie było”: X dni bez wizyty → mail z kodem (tylko gościom ze zgodą).
- [ ] Urodziny: tydzień przed → zaproszenie (tylko ze zgodą i podaną datą).
- [ ] Podsumowanie tygodnia w porannym mailu w poniedziałek: nowi goście, użyte kody, opinie.

**Etap 2: gdy restauracja płaci za premium**
- [ ] SMS przez polską bramkę (SMSAPI / SerwerSMS, ok. 0,10–0,20 zł/szt.), koszt SMS-ów przenoszony na restaurację.
- [ ] „Jedno zdanie → oferta dnia”: właściciel pisze w panelu „za dużo skrzydełek, pusto w poniedziałek”, Claude robi treść, właściciel **zatwierdza** przed wysyłką do listy ze zgodą.
- [ ] Poleć znajomego: kod dla obu osób.

**Świadomie pomijamy:** agenta AI rezerwującego z odpowiedzi SMS (link do rezerwacji robi to samo bez AI) i AI odpowiadające o alergenach (ryzyko prawne i zdrowotne — tylko cytat z menu, reszta do obsługi).

**Do ustalenia:** cena pakietu, kto pisze treści kampanii (my czy restauracja), umowa powierzenia obejmująca marketing.

## Co mówić przy sprzedaży (pitch)

- **Lista oczekujących na pełny wieczór: wspomnieć jako dodatek na życzenie.** Gdy nie ma miejsca, obsługa zapisuje imię, telefon i godzinę, a gdy ktoś odwoła, panel podpowiada, do kogo zadzwonić. W panelu jest wyłączona (decyzja z 01.01.2027), baza ją ma (migracja 0010). Gdy restauracja ją zechce: przywrócić przycisk i pasek w panelu, ok. 1 zadanie, bez migracji. Nie obiecywać jako gotowej od ręki.
- [ ] **Kto co może w panelu: pokazać w pitchu, a najlepiej jako slajd w prezentacji oferty.** Sens dla klienta: obsługa robi swoją pracę, a niczego ważnego nie przestawi ani nie skasuje. Pilnuje tego baza, nie tylko ukryte przyciski.

  | | Właściciel | Obsługa |
  |---|---|---|
  | Rezerwacje: dodać, zmienić, przesadzić, anulować, przywrócić | tak | tak |
  | „Przyszli”, „Wyszli”, „Nie przyszedł”, gość z ulicy | tak | tak |
  | Zapytania o duże grupy | tak | tak |
  | Goście: historia i notatki | tak | tak |
  | Blokady (zamknięty dzień albo godziny) | tak | tak |
  | Statystyki | tak | tak |
  | Powiadomienia na swoim telefonie | tak | tak |
  | Kiedy stolik robi się żółty | tak | tak |
  | Usunięcie gościa z bazy | tak | nie |
  | „Edytuj salę” i stoliki | tak | nie |
  | Włączanie i wyłączanie rezerwacji online | tak | nie |
  | Godziny otwarcia | tak | nie |
  | Zasady: największa grupa, czas przy stoliku, odwołania, spóźnienia | tak | nie |
  | Maile: skrzynka restauracji, przypomnienia, poranny mail | tak | nie |

  Na żywo do pokazania: `/probny/` (właściciel) i `/probny/?obsluga` (obsługa). Przy wdrożeniu obsługa dostaje osobne konto.

## Wycena Alticcio (pierwszy klient)

- [ ] **Cena partnerska na start:** zniżka w zamian za zgodę na case study (opis wdrożenia, zrzuty panelu, liczby z „Statystyk”) i referencję (cytat właściciela, logo na naszej stronie, ewentualnie telefon do polecenia). Zgoda na piśmie w umowie, razem z tym, co wolno pokazać.
- [ ] Ustalić: wysokość zniżki, na jak długo (np. pierwszy rok), co po tym okresie (cena regularna).
- Lista atutów do oferty: `FUNKCJE.md` + rozmowa 10.12.2026 (strona, rezerwacje, panel, bezpieczeństwo, obsługa, plany).

## Czeka na klienta

- **Przy domknięciu KAŻDEJ restauracji (po podpięciu domeny), żeby działały statystyki źródeł:**
  - wizytówka Google → *Rezerwacje* → `https://<domena>/?ref=google#rezerwacja`,
  - wizytówka Google → *Witryna* → `https://<domena>/?ref=google`,
  - bio Instagrama → `https://<domena>/?ref=instagram#rezerwacja`, Facebook → `?ref=facebook`,
  - ulotki / kody QR → `?ref=ulotka` (albo inna nazwa). Szczegóły: README, „Przycisk Zarezerwuj”.

- **Alticcio, pokazać przy domknięciu:** formularz rezerwacji na stronie ma teraz ostre rogi. Pokazać też wersję zaokrągloną (`git show a129768:clients/sklepy/active/alticcio/css/booking.css`) i niech wybiorą.
- **Alticcio:** prawdziwa lista stolików i domena. Wtedy: maile z `@alticcio.pl` przez Resend (sekcja maili wyżej), `new_restaurant.sql` z prawdziwą salą, domena w Cloudflare Pages, zdjęcie `noindex` (też w `en/` i `de/`), pełne adresy w `hreflang` i `og:`, domena w Turnstile i w Supabase (`site_url` oraz adresy powrotne panelu), `RSAAS_SITES` na nową domenę, link w wizytówce Google i w bio Instagrama (README, „Przycisk Zarezerwuj…”).
- **Alticcio:** `notify_email` i decyzja o porannym mailu; treść zasad (PL/EN/DE).

## Kiedy będą płacący klienci

- **Supabase Pro (~100 zł/mies.), dopiero gdy zabraknie limitów Free:** dzienne backupy z przywracaniem jednym kliknięciem i brak usypiania. Patrz README, sekcja „Kiedy Pro”.

## Panel Sylwka: czego brakuje w bazie (od 01.01.2027)

Kiedy stolik robi się żółty (`soon_min`), restauracja ustawia już sama (migracja 0013), także zwykła obsługa (0014). Reszta czeka na informacje od restauracji o jej sali. Wtedy jedna migracja, po której `staff_config` ma oddawać `version` 13:

- wielkość sali: `dining_tables.room_scale` (0,75-2, domyślnie 1), zapis w `staff_set_table_layout`, odczyt w `staff_config`
- kształt stolika `booth` (kanapa): warunek kolumny `shape` i sprawdzanie w `staff_set_table_layout`
- scenariusze filmów w `scripts/film-panelu/` klikają w stary układ panelu, trzeba je dopasować przed następnym filmem
