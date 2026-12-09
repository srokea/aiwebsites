# RSaaS — do zrobienia

Kolejność = priorytet. Przy każdym punkcie: po co, zakres, co trzeba ustalić.

## 0. Rozbudowa z 28.11.2026: kod gotowy, czeka na wdrożenie

Ustalenia z rozmowy: status „oczekuje” tylko dla zapytań grupowych (reszta potwierdzona od razu), „nie przyszedł” klika obsługa (system tylko podświetla po 15 min), zapytanie grupowe od progu = maks. grupa online + 1.

- [x] Migracja `0004_features.sql` + `supabase/tests/features_test.sql` (blokady, statusy, źródła, języki, goście, zapytania, przypomnienia, izolacja A/B)
- [x] Panel: zakładki Rezerwacje / Zapytania / Goście / Blokady; „+ Rezerwacja telefoniczna”, „+ Gość z ulicy”, „Nie przyszedł” po 15 min z „Cofnij”, licznik wizyt i niestawień, notatka o gościu
- [x] Zmiana terminu przez gościa z linku w mailu (`/odwolaj/?zmien#token`), nowy mail z .ics
- [x] Formularz zapytania: grupa ponad limit online i lokal na wyłączność (mail do restauracji z Reply-To gościa, potwierdzenie dla gościa)
- [x] Baza gości z historią wizyt, usuwana po 24 mies. od ostatniej wizyty; usuwanie gościa w panelu
- [x] Plik .ics w potwierdzeniu i po zmianie, przypomnienie dzień przed, poranny mail (`/api/cron` + `.github/workflows/rsaas-cron.yml`)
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
- [ ] Uruchomić `migrations/0006_fixes.sql` w SQL Editor + `tests/fixes_0006_test.sql` (poprawki z przeglądu: blokady z kilku kawałków, odwołanie po zakończeniu). Potem push panelu (prettyPhone).
- [ ] Testy SQL na produkcji (`booking_test.sql`, `features_test.sql`) i lista „Sprawdzenie po wdrożeniu” z README: rezerwacja testowa w PL/EN/DE/UK, zmiana terminu z maila, zapytanie o grupę, panel („Przyszli”, „Nie przyszedł”, blokady).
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
- czy 24 miesiące to obronny okres przechowywania (dziś: `settings.guest_retention_months = 24`, usuwa `pg_cron` o 03:17 UTC),
- treść klauzuli „Historia wizyt” w `privacy.html` i obowiązek informacyjny przy rezerwacji telefonicznej i walk-inie (gość nie widzi wtedy strony),
- notatki o gościu: czy wpisywanie alergii (dane o zdrowiu, art. 9) jest dopuszczalne — panel prosi o „tylko to, co gość sam powiedział”,
- umowa powierzenia: agencja ↔ restauracja (my przetwarzamy dane gości w ich imieniu).

## 1. Restauracja sama zmienia godziny, stoliki i zasady (do zbudowania)

**Odpowiedź: tak, da się.** Ten sam panel dostaje zakładkę „Ustawienia”, a uprawnienia działają tak jak przy rezerwacjach, czyli obsługa widzi i zmienia tylko swoją restaurację.

**Zakres:**
- **Godziny otwarcia:** każdy dzień tygodnia, w tym „zamknięte”.
- **Stoliki:** dodawanie, zmiana liczby miejsc i „od ilu osób”, wyłączanie stolika. Usuwania nie ma, bo stolik mógł mieć rezerwacje.
- **Zasady:** maks. grupa online, czasy przy stoliku, wyprzedzenie, horyzont, limit na numer, treść zasad (PL/EN/DE), termin odwołania z maila, próg „nie przyszedł”, przypomnienia, poranny mail i jego godzina, skrzynka `notify_email`.
- **Wyłączenie rezerwacji online** jednym przyciskiem, np. na remont albo zamkniętą imprezę.
- **Kontrola poprawności w bazie:** największy stolik musi mieć co najmniej tyle miejsc, ile wynosi maks. grupa, a zmiana nie może unieważnić przyszłych rezerwacji.
- ~~Dni wyjątkowe~~ — zrobione jako „Blokady” (pkt 0).
- **Przy okazji:** godziny na stronie (tabela i JSON-LD) wczytywane z bazy. Znika wtedy problem „godziny w dwóch miejscach”.

**Do ustalenia:** czy każdy pracownik może zmieniać ustawienia, czy tylko właściciel. Wtedy w tabeli `staff` potrzebna jest rola `owner` lub `staff`. To samo dotyczy usuwania gości i blokad (dziś może każdy z obsługi).

## 2. Maile nie w spamie — kod gotowy, czeka na domenę

**Dlaczego dziś trafiają do spamu:** maile wychodzą ze zwykłego `@gmail.com` restauracji. Problemem jest świeże konto bez historii, które nagle wysyła automatyczne maile z linkami. Przy przypomnieniach i porannych mailach będzie ich więcej, więc to teraz ważniejsze.

**Rozwiązanie:** Resend z **domeny agencji** (plan darmowy 3000 maili/mies.). Kod jest gotowy (`server/mailer.js`): wystarczy w Cloudflare Pages ustawić `RESEND_API_KEY`, `MAIL_FROM` (np. `rezerwacje@<domena-agencji>.pl`) i `REPLY_TO` (skrzynka restauracji) — mają pierwszeństwo przed `SMTP_*`.
- W DNS domeny agencji raz SPF, DKIM i DMARC (Resend podaje rekordy). Działa dla wszystkich restauracji.
- Resend ma umowę powierzenia danych (RODO), czego zwykły Gmail nie ma → potem poprawić `privacy.html` („wysyłamy przez Resend”).
- Ten sam serwis może wysyłać maile Supabase Auth (reset hasła).

**Do ustalenia:** domena agencji, której użyjemy. Potrzebny jest dostęp do jej DNS (zmiana DNS = po zgodzie).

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

## Do decyzji: powiadomienie na telefon obsługi o nowej rezerwacji / zapytaniu

Pomysł z 28.11. Rezerwacje online są potwierdzane automatycznie, więc **nikt nie musi ich akceptować**. Powiadomienie służyłoby tylko do tego, żeby obsługa wiedziała na bieżąco, szczególnie o zapytaniach o grupy, na które trzeba odpisać.
- **Najprostsze, bez nowej aplikacji:** panel jako aplikacja na ekranie głównym (PWA) + Web Push. Działa na Androidzie i na iPhonie (iOS 16.4+ po „Dodaj do ekranu początkowego”). Darmowe, bez sklepu z aplikacjami, ten sam login. Ok. 1 dzień pracy.
- **ntfy:** darmowa aplikacja z gotowymi powiadomieniami, ale osobna rzecz do zainstalowania i dodatkowa usługa. Raczej nie.
- **Osobna aplikacja (sklepy):** za dużo zachodu przy tej skali.

Rekomendacja: PWA + Web Push, gdy któryś klient o to poprosi.

## Pomysł: plan sali (widok z góry) i wirtualny spacer

Rozmowa z 28.11.
- **Plan sali w panelu (realne, ok. 2–4 dni).** Stoliki dostają pozycję i kształt (`dining_tables`: x, y, kształt, obrót). Panel rysuje salę z góry w kolorach stanu: wolny, zarezerwowany, spóźnia się, są na miejscu. Klik w stolik pokazuje rezerwację, „+ Gość z ulicy” wybiera stolik na mapie, a w trybie edycji obsługa przeciąga stoliki. Na miejscu potrzebne: zdjęcie sali, szkic z wymiarami i numery stolików.
- **Wybór stolika przez gościa na stronie:** dopiero po planie w panelu, jeśli klient chce. Wymaga dodatkowych reguł (np. „przy oknie” jako życzenie, nie gwarancja).
- **Wirtualny spacer 360°:** osobno od rezerwacji. Panorama na stronie (np. Pannellum, darmowe) albo zdjęcia 360 w wizytówce Google. Klikalne stoliki w panoramie to dużo pracy przy małym zysku.

## Pakiet premium „Powroty gości” (po domknięciu Alticcio)

Pomysł z 29.11.2026, z rolki o automatyzacji dla restauracji (raport: `reels/raporty/2026-11-29-restauracja-qr-lojalnosc.md`). Płatny dodatek do abonamentu RSaaS, nie część podstawy. **Nie zaczynać przed domknięciem Alticcio i RODO z pkt 0** — zgody marketingowe dokładają osobną warstwę prawną.

Połowa fundamentu już jest: baza gości z historią wizyt (numer telefonu), źródła `?ref=` (QR na stole = `?ref=stolik`), `/api/cron` (przypomnienia, poranny mail).

**Etap 1: mailem, prawie bez kosztów**
- [ ] Zgoda marketingowa: osobny, **niezaznaczony** checkbox w widgecie i przy QR, rejestr zgód (kiedy, skąd, treść zgody), wypis jednym kliknięciem z każdego maila. Rabat nie może zależeć od zgody.
- [ ] QR na stole → krótki formularz (imię, telefon/e-mail, zgoda; urodziny opcjonalnie) → kod na przystawkę ważny 14 dni, realizacja w panelu („Kod użyty”).
- [ ] Prośba o opinię Google ~2 h po zakończonej wizycie (z historii wizyt). Spójne z produktem Opinie Google (`templates/automations/`) — nie dublować.
- [ ] „Dawno Cię nie było”: X dni bez wizyty → mail z kodem (tylko gościom ze zgodą).
- [ ] Urodziny: tydzień przed → zaproszenie (tylko ze zgodą i podaną datą).
- [ ] Podsumowanie tygodnia w porannym mailu w poniedziałek: nowi goście, użyte kody, opinie.

**Etap 2: gdy restauracja płaci za premium**
- [ ] SMS przez polską bramkę (SMSAPI / SerwerSMS, ok. 0,10–0,20 zł/szt.), koszt SMS-ów przenoszony na restaurację.
- [ ] „Jedno zdanie → oferta dnia”: właściciel pisze w panelu „za dużo skrzydełek, pusto w poniedziałek”, Claude robi treść, właściciel **zatwierdza** przed wysyłką do listy ze zgodą.
- [ ] Poleć znajomego: kod dla obu osób.

**Świadomie pomijamy:** agenta AI rezerwującego z odpowiedzi SMS (link do rezerwacji robi to samo bez AI) i AI odpowiadające o alergenach (ryzyko prawne i zdrowotne — tylko cytat z menu, reszta do obsługi).

**Do ustalenia:** cena pakietu, kto pisze treści kampanii (my czy restauracja), umowa powierzenia obejmująca marketing.

## Czeka na klienta

- **Przy domknięciu KAŻDEJ restauracji (po podpięciu domeny), żeby działały statystyki źródeł:**
  - wizytówka Google → *Rezerwacje* → `https://<domena>/?ref=google#rezerwacja`,
  - wizytówka Google → *Witryna* → `https://<domena>/?ref=google`,
  - bio Instagrama → `https://<domena>/?ref=instagram#rezerwacja`, Facebook → `?ref=facebook`,
  - ulotki / kody QR → `?ref=ulotka` (albo inna nazwa). Szczegóły: README, „Przycisk Zarezerwuj”.

- **Alticcio:** prawdziwa lista stolików i domena. Wtedy: `new_restaurant.sql` z prawdziwą salą, domena w Cloudflare Pages, zdjęcie `noindex` (też w `en/` i `de/`), pełne adresy w `hreflang` i `og:`, domena w Turnstile i w Supabase (`site_url` oraz adresy powrotne panelu), `RSAAS_SITES` na nową domenę, link w wizytówce Google i w bio Instagrama (README, „Przycisk Zarezerwuj…”).
- **Alticcio:** `notify_email` i decyzja o porannym mailu; treść zasad (PL/EN/DE).

## Kiedy będą płacący klienci

- **Supabase Pro (~100 zł/mies.):** dzienne backupy z przywracaniem jednym kliknięciem i brak usypiania. Patrz README, sekcja „Kiedy Pro”.
