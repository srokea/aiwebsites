# RSaaS — Restaurant Software as a Service

Wspólny system rezerwacji stolików dla wielu restauracji. **Jeden** projekt Supabase obsługuje restauracje A, B, C…: poprawkę wgrywasz raz i działa u wszystkich. Pierwsza restauracja to Alticcio (`clients/sklepy/active/alticcio`).

Stack: statyczne strony restauracji + Supabase (baza, realtime, logowanie panelu) + Cloudflare Pages (hosting, funkcje `/api/*`, Turnstile) + maile przez Resend (domena agencji) albo Gmail SMTP restauracji + GitHub Actions (backup, przypomnienia). Koszt: 0 zł na planach Free; przejście na Supabase Pro (~25 $/mies.) — patrz [Kiedy Pro](#kiedy-przejść-na-supabase-pro).

```
gość ── strona restauracji (/, /en/, /de/, /uk/ · #booking-app) ── js/rsaas/booking.js (+ inquiry.js, i18n.js)
          ├─ konfiguracja + wolne godziny ─ Supabase (publishable, RPC get_public_config / get_available_slots, slug z js/config.js)
          ├─ realtime „availability:<slug>” ─ Supabase (kanał broadcast, niesie tylko datę)
          ├─ POST /api/reserve ─┐
          └─ POST /api/inquiry ─┴── functions/api/[[path]].js strony → rsaas/server/api.js
                                     ├─ Turnstile (czy to człowiek)
                                     ├─ Supabase RPC (klucz secret, slug ze zmiennej RESTAURANT_SLUG)
                                     └─ mail (+ .ics) ─ rsaas/server/mailer.js: Resend albo Gmail SMTP
gość zamawia jedzenie (domyślnie wyłączone) ── POST /api/order ── te same funkcje ── mail i push do restauracji, mail do gościa
                    (odwołanie z /zamowienie/#<token>) └─ POST /api/order-cancel ── mail „ANULOWANE” i push
gość z maila ── /odwolaj/#<token> ── js/rsaas/cancel.js ── Supabase (publishable, RPC po tokenie)
                    (zmiana terminu) └─ POST /api/change ── mail z nowym terminem i .ics
obsługa ── /panel/ ── js/rsaas/panel.js ─── Supabase (logowanie; widzi tylko swoje restauracje: tabela staff + RLS)
                    (rezerwacja tel. z e-mailem) └─ POST /api/confirm-mail ── mail z potwierdzeniem
                    (zmiana / anulowanie przez obsługę) └─ POST /api/staff-mail ── mail do gościa
                    (gość odwołał z linku) └─ POST /api/cancelled ── powiadomienie na telefony obsługi
nowa rezerwacja online / zapytanie ── po odpowiedzi do gościa (waitUntil) ── rsaas/server/push.js ── Web Push (VAPID) ── telefony obsługi (/panel/sw.js)
GitHub Actions ── codziennie: ping + zaszyfrowany pg_dump (artefakt, 30 dni)
               └─ co godzinę: POST /api/cron każdej strony ── przypomnienia „jutro u nas” + poranny mail z listą dnia
```

## Zasady bezpieczeństwa (nie łamać przy zmianach)

- **Restaurację wskazuje slug.** Gość: z `js/config.js`. Zapis rezerwacji: wyłącznie ze zmiennej `RESTAURANT_SLUG` w Cloudflare — nigdy z treści żądania. Dzięki temu strona A nie zapisze rezerwacji u B.
- **Gość nie dotyka tabel.** Kluczem publishable da się tylko: pobrać konfigurację i wolne godziny restauracji, podejrzeć/odwołać **jedną** rezerwację tokenem z maila (64 znaki losowe; w bazie leży tylko skrót).
- **Obsługa widzi tylko swoje restauracje.** Każda funkcja panelu sprawdza `public.staff`; RLS na `reservations` filtruje podgląd na żywo. Cudza rezerwacja wygląda jak nieistniejąca (`not_found`).
- **Podwójną rezerwację blokuje baza** (`reservations_no_overlap`), a stolik innej restauracji — złożony klucz obcy. Nie kod strony.
- **Cron po sekrecie.** `/api/cron` działa tylko z nagłówkiem `authorization: Bearer <CRON_SECRET>` (min. 32 znaki, porównanie w stałym czasie). Inne `/api/*` przyjmują żądania wyłącznie z własnej strony (nagłówek Origin).
- Testy izolacji (sekcja 10 w `supabase/tests/booking_test.sql` i cały `supabase/tests/features_test.sql`) muszą przechodzić przed każdym wdrożeniem zmian w SQL.

Plan rozwoju i znane braki: [TODO.md](TODO.md).

## Co dostaje restauracja

Pełna ściąga z wartościami domyślnymi i kartą ustawień do domknięcia klienta: [FUNKCJE.md](FUNKCJE.md).

| Funkcja | Gdzie | Uwagi |
|---|---|---|
| Rezerwacja online, potwierdzona od razu | widget na stronie | język strony (pl/en/de/uk) zapisuje się przy rezerwacji, w nim wychodzą maile |
| Zmiana terminu i odwołanie z maila | `/odwolaj/#token` (`?zmien` = od razu zmiana) | do `guest_cancel_min_before` przed wizytą; ta sama rezerwacja, nowy mail z .ics |
| Plik .ics w potwierdzeniu | załącznik maila | po zmianie terminu kalendarz podmienia wydarzenie (UID + SEQUENCE) |
| Przypomnienie dzień przed | `/api/cron` | 3–30 godz. przed, tylko gdy rezerwacja zrobiona ≥ dobę wcześniej, wysyłka 9:00–21:00; `settings.reminders` |
| Poranny mail z listą dnia | `/api/cron` → `restaurants.notify_email` | `settings.daily_digest` (domyślnie włączony, działa przy ustawionym `notify_email`), `digest_hour` |
| Rezerwacja telefoniczna, gość z ulicy | panel → „Rezerwacje” | bez limitów gościa; z e-mailem → potwierdzenie mailem |
| „Nie przyszedł” / „Przyszli” | panel, po `noshow_grace_min` (15) od startu wiersz żółty | nic nie dzieje się samo; „Przyszli” (od 1 h przed) zdejmuje żółte, „Nie przyszedł” od razu zwalnia stolik; oba z „Cofnij” |
| Licznik niestawień i wizyt, notatka | panel → przy rezerwacji i „Goście” | gość = numer telefonu w danej restauracji; historia znika po `guest_retention_months` (24) |
| Zapytanie o grupę / lokal na wyłączność | widget → „Wyślij zapytanie” | od `max_party` + 1 osób; status „oczekuje” w panelu; mail do `notify_email` z Reply-To gościa |
| Blokady dni i godzin | panel → „Blokady” | gość nie zarezerwuje online; istniejące rezerwacje zostają, panel pokazuje listę do obdzwonienia |
| Źródło rezerwacji | `?ref=google` / `?ref=instagram` w linku | plakietka „z Google” w panelu |
| Statystyki źródeł | panel → „Statystyki” | Google / Instagram / strona bez źródła / telefon / z ulicy / własne dopiski; liczby dzienne w `daily_stats` (bez danych osobowych, zostają po usunięciu rezerwacji) |
| Panel próbny | `/probny/` | ten sam panel bez logowania, na zmyślonych danych (`client/demo-api.js`); nie łączy się z bazą, nic nie wysyła, „Zacznij od nowa” czyści zmiany; `build.sh` robi go z `panel/index.html` |
| Zamówienia jedzenia (domyślnie wyłączone) | `POST /api/order`, `POST /api/order-cancel`, `/zamowienie/#token` | odbiór i dowóz na dziś, płatność na miejscu; włącznik `order_settings.enabled`, wymaga `notify_email` i migracji 0012; ceny liczy baza; dane zamówień usuwane po 14 dniach (`order_settings.retention_days`) |
| Powiadomienie na telefon | panel → pasek u góry | nowa rezerwacja online i nowe zapytanie; PWA + Web Push, treść bez danych gościa, każdy z obsługi włącza na swoim telefonie; wymaga `VAPID_*` |

### Przycisk „Zarezerwuj” w Google i na Instagramie

Pełnego „Reserve with Google” (rezerwacja bez wychodzenia z Map) **nie obiecujemy** — wymaga partnerstwa z Google. Za darmo da się:

- **Wizytówka Google:** Profil firmy → *Rezerwacje* (*Bookings*) → *Dodaj link* → `https://<domena>/?ref=google#rezerwacja`. Pokazuje się jako przycisk „Zarezerwuj” w wizytówce. Wersje językowe: Google sam wybiera jeden link, więc dajemy polski (strona ma przełącznik PL/EN/DE/UA).
- **Instagram:** oficjalny przycisk akcji „Zarezerwuj” działa tylko z partnerami Meta (Resy, TableCheck itp.) — naszego linku tam nie podepniemy. Zamiast tego link w bio (*Edytuj profil → Linki*): `https://<domena>/?ref=instagram#rezerwacja`.
- **Pole „Witryna” w wizytówce Google** (Profil firmy → *Edytuj profil → Kontakt → Witryna*): `https://<domena>/?ref=google`. Dzięki temu do „Google” liczą się też osoby, które kliknęły zwykły link do strony, a potem zarezerwowały. Strona pamięta źródło do zamknięcia karty, także po zmianie języka.
- **Własne źródła:** dowolny dopisek, np. kod QR na ulotce `https://<domena>/?ref=ulotka#rezerwacja` albo `?ref=tiktok`. W panelu → *Statystyki* każdy dopisek ma osobny wiersz.
- To samo na Facebooku: przycisk „Zarezerwuj”/„Wyślij wiadomość” z linkiem `?ref=facebook`, o ile Facebook pozwala na zwykły link w danym typie strony.

## Restauracje w RSaaS

| Slug | Strona w repo | Cloudflare Pages | Adres |
|---|---|---|---|
| `alticcio` | `clients/sklepy/active/alticcio` | projekt `alticcio` (Git, watch paths: folder strony + `rsaas/*`) | https://alticcio.pages.dev (bez domeny, `noindex`) |

Projekt Pages bez *watch paths* buduje się przy **każdym** commicie w repo — buildy innych klientów lądują w kolejce jako „queued”. Zawsze ustawiaj watch paths.

## Struktura

| Ścieżka | Co |
|---|---|
| `supabase/migrations/` | schemat, funkcje, uprawnienia + realtime + retencja. Po kolei 0001 → 0014 |
| `supabase/new_restaurant.sql` | szablon dodania restauracji (idempotentny) |
| `supabase/tests/booking_test.sql`, `features_test.sql` | testy logiki i izolacji, kończą się `rollback` |
| `client/` | kod przeglądarki: widget, zapytanie, panel, zmiana/odwołanie, teksty pl/en/de/uk (`i18n.js`). `build.sh` strony kopiuje go do `dist/js/rsaas/`. Importuje `../config.js` strony |
| `server/` | `/api/*` (`api.js`), wysyłka (`mailer.js`: Resend / SMTP), treści maili, `.ics`, powiadomienia push (`push.js`, `push-messages.js`, `webpush.js` na WebCrypto). `build.sh` kopiuje go do `.rsaas/` strony |
| `client/panel.js` | logowanie, układ ekranu (od 768 px menu po lewej, na telefonie pasek na dole; przy rezerwacji obok formularza plan do wyboru stolika), zapytania, goście, blokady |
| `client/panel-nav.js`, `panel-home.js`, `panel-search.js`, `icons.js` | menu boczne i dolny pasek, pulpit, wyszukiwarka, ikony |
| `client/panel-day.js`, `panel-agenda.js`, `agenda.js` | „Rezerwacje”: dzień i tydzień jako kalendarz, lista oczekujących; rysowanie; logika bez DOM-u |
| `client/panel-reservation.js`, `panel-form.js` | karta rezerwacji z przyciskami; formularz (telefon, z ulicy, zmiana, przesadzenie) |
| `client/floor-plan.js`, `client/panel-floor.js` | plan sali z góry: logika (stany, układ, sale, bez DOM-u) i rysowanie (stan sali, edycja, wybór jednego lub kilku stolików) |
| `client/modal.js` | okno na środku panelu (natywny `<dialog>`); wygląd `.pn-modal` w `panel/index.html` strony |
| `client/phone-slots.js`, `closure-format.js`, `panel-stats.js` | wolne godziny przy rezerwacji telefonicznej, opisy blokad, widok statystyk |
| `client/sw/panel-sw.js` | service worker panelu (tylko push), kopiowany do `panel/sw.js` |
| `scripts/vapid-keys.mjs` | para kluczy VAPID dla powiadomień (wypisuje na ekran) |
| `tests/` | testy Node (bez sieci) i test wyścigu |
| `../.github/workflows/rsaas-backup.yml` | backup + ping |
| `../.github/workflows/rsaas-cron.yml` | co godzinę `/api/cron` każdej strony (przypomnienia, poranny mail) |

Strona restauracji ma u siebie tylko to, co jej własne: `index.html` (+ `en/`, `de/`, `uk/`, jeśli ma wersje językowe), `css/booking.css`, `panel/index.html`, `odwolaj/index.html` (logo, tytuł), `js/config.js`, `functions/api/[[path]].js` (kolory i podpis maila) i `build.sh`.

---

## Jednorazowo: projekt Supabase „rsaas”

1. Nowy projekt **rsaas**, **region: Central EU (Frankfurt)** (polityki prywatności restauracji się na to powołują).
2. Organization → Legal Documents → zaakceptuj **DPA**.
3. Migracje, po kolei, każdy plik w całości (SQL Editor albo `psql`, patrz [Praca lokalna](#praca-lokalna)):
   `0001_schema.sql` → `0002_functions.sql` → `0003_security_realtime.sql` → `0004_features.sql` → `0005_stats.sql` → `0006_fixes.sql` → `0007_settings.sql` (istniejące konta obsługi dostają rolę `owner`, nowe `staff`) → `0008_push.sql` (powiadomienia na telefon) → `0009_floor_plan.sql` (plan sali: pozycja, kształt i obrót stolików) → `0010_panel.sql` (zmiana i przywracanie rezerwacji, „wyszli”, spóźnienia, łączone stoliki, sale, oczekujący, maile od obsługi, dane gościa 12 mies.) → `0011_moved_back.sql` (powrót do poprzedniego stolika kasuje ślad „przeniesieni z…”) → `0012_orders.sql` (zamówienia jedzenia, domyślnie wyłączone) → `0013_soon_min.sql` (ile minut przed rezerwacją stolik robi się żółty, niezależna od 0012) → `0014_staff_soon_min.sql` (ten próg zmienia też obsługa). Panel bez 0010 działa, tylko nie pokazuje nowych przycisków (`staff_config` → `version`).
4. `supabase/tests/booking_test.sql`, `features_test.sql`, `settings_0007_test.sql`, `push_0008_test.sql`, `floor_plan_0009_test.sql`, `panel_0010_test.sql` i `orders_0012_test.sql` → w każdym musi pojawić się `WSZYSTKIE TESTY OK` (część testów przypomnień działa tylko między 9 a 21 czasu warszawskiego).
5. **Authentication → Sign In / Providers:** wyłącz *Allow new users to sign up*. Provider *Email* zostaw.
6. **Authentication → SMTP Settings:** włącz własne SMTP — skrzynka **agencji** (`smtp.gmail.com`, port 465, hasło do aplikacji Google). Bez tego Supabase wysyła tylko kilka maili z resetem hasła na godzinę dla wszystkich restauracji razem.
7. **Authentication → URL Configuration:** *Site URL* = strona agencji; do *Redirect URLs* dopisuj `https://<domena>/panel/` każdej restauracji.
8. **Realtime → Settings:** *Allow public access* **włączone** (kanały `availability:<slug>` są publiczne i niosą wyłącznie datę).
9. **Project Settings → API Keys:** *Project URL*, klucz **publishable**, klucz **secret**. **Connect → Session pooler:** connection string (do backupu i `psql`).
10. Backup: patrz [Backup](#backup-i-przywracanie).

## Nowa restauracja

Od klienta: lista stolików (oznaczenie, miejsca, od ilu osób przy dużych), maks. grupa online, godziny otwarcia, treść zasad, skrzynka na zapytania o grupy (`notify_email`) i czy chce poranny mail, skrzynka Gmail na potwierdzenia (dopóki nie ma Resend), e-mail konta obsługi, pełna nazwa firmy i NIP (do `privacy.html`).

1. Skopiuj `supabase/new_restaurant.sql`, zamień `alticcio` na nowy slug (małe litery, cyfry, myślniki) i wpisz dane klienta. Uruchom.
2. Konto obsługi: Authentication → Users → *Add user* (e-mail + hasło min. 10 znaków, *Auto Confirm*). Potem w SQL Editor:
   ```sql
   -- właściciel (ustawienia, usuwanie gości). Bez 'owner' konto dostaje rolę 'staff'.
   insert into public.staff (user_id, restaurant_id, role)
   select u.id, x.id, 'owner' from auth.users u, public.restaurants x
   where u.email = 'wlasciciel@example.com' and x.slug = '<slug>';
   ```
   Zwykła obsługa (rezerwacje, goście bez usuwania, blokady, z „Ustawień” tylko próg żółtego stolika): ten sam zapis bez kolumny `role` albo z `'staff'`. Zmiana roli istniejącego konta:
   ```sql
   update public.staff set role = 'staff'  -- albo 'owner'
   where restaurant_id = (select id from public.restaurants where slug = '<slug>')
     and user_id = (select id from auth.users where email = 'osoba@example.com');
   ```
3. Redirect URL panelu: `https://<domena>/panel/` (punkt 7 wyżej).
4. Turnstile: Dashboard → Turnstile → *Add widget*, hostnames `<domena>` i `<projekt>.pages.dev`, tryb **Managed**.
5. Strona: skopiuj z Alticcio `build.sh`, `functions/api/[[path]].js`, `js/config.js`, `panel/index.html`, `odwolaj/index.html`, `css/booking.css`, sekcję `#booking-app` i skrypt modułu rezerwacji z `index.html` (`mountBooking(…, { lang, privacyUrl })`). W `config.js`: `RESTAURANT_SLUG`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TURNSTILE_SITE_KEY`, telefon. W `functions/api/[[path]].js`: `BRAND` (kolor akcentu, tło, podpis). Logo i tytuł w `panel/` i `odwolaj/`. Wersje `en/`, `de/`, `uk/`: kopia `index.html` i `privacy.html` z `../` przed ścieżkami zasobów, `lang` w `<html>` i w `mountBooking`, dopisane do `cp -R` w `build.sh`. Wersja `uk/` potrzebuje fontów z cyrylicą (`fonts/*-cyrillic.woff2` + bloki `@font-face` jak w Alticcio `uk/index.html` i `odwolaj/index.html`).
6. Gmail restauracji: weryfikacja dwuetapowa → https://myaccount.google.com/apppasswords → 16 liter = `SMTP_PASSWORD`.
7. Cloudflare Pages — projekt z repo:

   | Ustawienie | Wartość |
   |---|---|
   | Root directory | `clients/<branża>/active/<klient>` |
   | Build command | `sh build.sh` |
   | Build output directory | `dist` |
   | Build watch paths (Include) | `clients/<branża>/active/<klient>/*` **oraz** `rsaas/*` |

   *Settings → Variables and Secrets* (Production **i** Preview, typ **Secret**):

   | Nazwa | Wartość |
   |---|---|
   | `RESTAURANT_SLUG` | slug z kroku 1 |
   | `SUPABASE_URL` | `https://<projekt>.supabase.co` |
   | `SUPABASE_SECRET_KEY` | `sb_secret_…` |
   | `TURNSTILE_SECRET_KEY` | sekret widgetu |
   | `SMTP_USER` | Gmail restauracji (dopóki nie ma Resend) |
   | `SMTP_PASSWORD` | hasło do aplikacji |
   | `RESEND_API_KEY`, `MAIL_FROM`, `REPLY_TO` | zamiast SMTP, gdy agencja ma domenę w Resend: `MAIL_FROM` = np. `rezerwacje@<domena-agencji>`, `REPLY_TO` = skrzynka restauracji. Gdy są ustawione, mają pierwszeństwo przed SMTP |
   | `CRON_SECRET` | ten sam co sekret `RSAAS_CRON_SECRET` w GitHub Actions (≥ 32 losowe znaki) |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | powiadomienia na telefon, patrz [niżej](#powiadomienia-na-telefon-obsługi). Brak = funkcja wyłączona, przycisk w panelu się nie pokazuje. Prywatny klucz jako **Secret** |

   Potem GitHub → Settings → Secrets and variables → Actions: dopisz adres strony do zmiennej `RSAAS_SITES` (adresy oddzielone spacją). Bez tego nie wyjdą przypomnienia ani poranny mail.

8. Security → WAF → *Rate limiting rules* (strefa domeny): `/api/*` (bez `/api/cron`), np. 10 żądań / 10 s na IP → Block. Darmowa reguła; uzupełnia Turnstile i limit na numer.
9. `privacy.html` restauracji: podwykonawcy Supabase (Frankfurt), Cloudflare, Google. Usuń `noindex` z `index.html` i `privacy.html` (panel i `/odwolaj/` zostają `noindex`).
10. [Sprawdzenie po wdrożeniu](#sprawdzenie-po-wdrożeniu).

## Powiadomienia na telefon obsługi

Nowa rezerwacja online i nowe zapytanie (grupa / lokal na wyłączność) wysyłają krótkie powiadomienie na telefony obsługi. Informacyjne: rezerwacji nikt nie akceptuje. Treść **bez danych gościa** („Nowa rezerwacja” + „sob 14.12, 19:00, 4 os.”), bo przechodzi przez usługi push Google / Apple / Mozilli i ląduje na ekranie blokady. Wysyłka idzie po odpowiedzi do gościa (`context.waitUntil`); jej błąd nigdy nie psuje rezerwacji.

**Wdrożenie (raz na projekt, potem raz na restaurację):**
1. `node rsaas/scripts/vapid-keys.mjs` — wypisuje parę kluczy na ekran, niczego nie zapisuje. Prywatnego nie wklejaj do repo ani czatu.
2. Cloudflare Pages → Variables and Secrets (Production i Preview): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (**Secret**), `VAPID_SUBJECT` = `mailto:<skrzynka agencji>` (adres, pod który usługa push może napisać w razie problemów; np. `mailto:kontakt@example.com`, wpisz prawdziwy tylko w Cloudflare). Ta sama para może służyć wszystkim restauracjom; zmiana pary wyłącza istniejące telefony (trzeba kliknąć „Włącz” jeszcze raz).
3. Supabase: `0008_push.sql`, potem `push_0008_test.sql` (`WSZYSTKIE TESTY OK`).
4. Push kodu (Pages przebudowuje stronę; `build.sh` kopiuje `rsaas/client/sw/panel-sw.js` do `panel/sw.js`). Nowa restauracja: kopia `panel/` z Alticcio (manifest, ikony, `index.html`) i linijka `cp … panel/sw.js` z `build.sh`, `_headers` z regułą dla `/panel/sw.js`. W `manifest.webmanifest` zmień nazwę i kolory.
5. Test na prawdziwym telefonie (lista w [Sprawdzenie po wdrożeniu](#sprawdzenie-po-wdrożeniu)).

**Instrukcja dla obsługi (do wysłania klientowi):**
- *Android (Chrome):* wejdź na `https://<domena>/panel/`, zaloguj się, u góry kliknij „Włącz powiadomienia na tym telefonie” i zezwól. Opcjonalnie menu ⋮ → „Zainstaluj aplikację” / „Dodaj do ekranu głównego”.
- *iPhone (iOS 16.4 lub nowszy):* otwórz panel w **Safari** → „Udostępnij” → „Dodaj do ekranu początkowego” → otwórz panel **z nowej ikony** na ekranie, zaloguj się, kliknij „Włącz powiadomienia na tym telefonie” i zezwól. W zwykłej karcie Safari przycisku nie będzie, tylko ta instrukcja.
- Każda osoba włącza je na swoim telefonie (właściciel i obsługa mogą). „Wyłącz” działa tylko na tym telefonie. Wylogowanie wyłącza powiadomienia do kolejnego logowania.
- Nic nie przychodzi? Sprawdź, czy powiadomienia dla przeglądarki / aplikacji są dozwolone w ustawieniach telefonu i czy telefon nie ma włączonego oszczędzania baterii dla Chrome.

**Co panel zapisuje w telefonie:** tylko service worker (`/panel/sw.js`), który obsługuje wyłącznie push. Nie cache'uje niczego i nie ma trybu offline, więc danych gości w telefonie nie zostaje.

**Nagłówki:** panel ma tylko `frame-ancestors 'none'` (pełnego CSP nie ma), więc service worker i manifest niczego nie wymagają. `_headers` strony ustawia `/panel/sw.js` na `Cache-Control: no-cache`.

## Sprawdzenie po wdrożeniu

- [ ] Sekcja Rezerwacja: kalendarz się wczytuje, są wolne godziny
- [ ] Rezerwacja testowa → „Potwierdzenie wysłaliśmy na …”, mail dochodzi (sprawdź spam), w mailu nazwa i adres **tej** restauracji
- [ ] W mailu jest załącznik `rezerwacja.ics` i otwiera się w kalendarzu telefonu z dobrą godziną
- [ ] Link „Zmień termin” → `/odwolaj/?zmien` → nowa godzina → „Zapisz” → przychodzi mail „Nowy termin”, w panelu nowa godzina i „zmieniona przez gościa”
- [ ] Link „Odwołaj” → „Odwołaj rezerwację” → „Tak, odwołaj” → godzina wraca, w panelu „Odwołana przez gościa”
- [ ] `/en/`, `/de/`, `/uk/`: widget po angielsku/niemiecku/ukraińsku, rezerwacja testowa → mail w tym języku (cyrylica w ładnym foncie)
- [ ] „Wyślij zapytanie” (grupa ponad limit) → mail na `notify_email` (Odpowiedz = gość) + potwierdzenie u gościa, w panelu „Zapytania” status „Oczekuje”
- [ ] Panel: „+ Rezerwacja telefoniczna” z e-mailem → mail z potwierdzeniem; „+ Gość z ulicy” → stolik znika z godzin online
- [ ] Panel → „Blokady”: zablokuj jutro → w widgecie jutro wyszarzone; usuń blokadę → wraca
- [ ] GitHub → Actions → *RSaaS cron* → *Run workflow* → w logu `HTTP 200` dla strony
- [ ] Druga karta na tej samej dacie: zajęta godzina znika **bez odświeżania**
- [ ] `/panel/`: logowanie, rezerwacja widoczna, „Na żywo”, anulowanie → godzina wraca u gościa
- [ ] Konto obsługi innej restauracji na tym `/panel/` → „brak dostępu”
- [ ] Powiadomienia (po ustawieniu `VAPID_*` i 0008): `POST /api/push-config` zwraca `enabled: true` i klucz publiczny; na Androidzie i iPhonie (z ikony) „Włącz powiadomienia” → rezerwacja testowa → przychodzi „Nowa rezerwacja” bez imienia i telefonu; zapytanie testowe → „Nowe zapytanie o grupę”; kliknięcie otwiera właściwą zakładkę; „Wyłącz” → kolejna rezerwacja nie powiadamia
- [ ] `/panel/sw.js` → nagłówek `cache-control: no-cache`; `/panel/manifest.webmanifest` otwiera się
- [ ] `https://<domena>/api/reserve` (GET) → `405`; `POST /api/cron` bez nagłówka → `401`
- [ ] `https://<domena>/brief.md`, `/lib/smtp.js`, `/.rsaas/server/smtp.js` → nie pokazują treści
- [ ] Nagłówki `/panel/` i `/odwolaj/`: `x-robots-tag: noindex`, `content-security-policy: frame-ancestors 'none'`
- [ ] Usuń rezerwację testową: `delete from public.reservations where guest_name = 'Test';`

## Backup i przywracanie

Supabase Free **nie robi kopii**. Robi je `.github/workflows/rsaas-backup.yml`: codziennie o 02:40 UTC zrzut `public` + `private` + kont obsługi, gzip, szyfrowanie **age**, artefakt na 30 dni. Ten sam workflow pinguje bazę, żeby projekt nie został uśpiony.

Konfiguracja (raz):
1. Lokalnie: `brew install age && age-keygen -o ~/rsaas-backup.key`. Linia `# public key: age1…` to klucz publiczny. **Plik `~/rsaas-backup.key` trzymaj poza repo** (np. menedżer haseł) — bez niego kopii nie odszyfrujesz.
2. GitHub → repo → Settings → Secrets and variables → Actions:
   secret `RSAAS_DB_URL` (Session pooler), variables `RSAAS_BACKUP_AGE_RECIPIENT`, `RSAAS_SUPABASE_URL`, `RSAAS_PUBLISHABLE_KEY`, `RSAAS_PING_SLUG`.
3. Actions → *RSaaS backup* → *Run workflow* → powinien powstać artefakt.

Przywracanie (np. do nowego projektu):
```bash
age -d -i ~/rsaas-backup.key rsaas-<data>.sql.gz.age | gunzip > rsaas.sql
psql "<connection string nowego projektu>" -v ON_ERROR_STOP=1 -f rsaas.sql
# potem 0003_security_realtime.sql jeszcze raz: publikacja realtime i zadanie pg_cron nie są w zrzucie
```
Raz na kwartał przywróć kopię do pustego projektu testowego i uruchom `booking_test.sql` i `features_test.sql` — kopia, której nikt nie odtworzył, nie jest kopią.

## Kiedy przejść na Supabase Pro

Gdy restauracje płacą abonament i rezerwacje są dla nich ważne. Pro (~25 $/mies. ≈ 100 zł, stała kwota niezależnie od liczby restauracji) daje dzienne backupy z przywracaniem jednym kliknięciem i brak usypiania. Zmiana planu nie wymaga zmian w kodzie. Workflow backupu można zostawić jako drugą kopię.

Limity Free przy kilkunastu restauracjach są daleko: baza 500 MB (rezerwacja ≈ 1 KB, kasowane po 30 dniach), ~200 równoczesnych połączeń realtime, logują się tylko pracownicy.

## Codzienne utrzymanie

**Stoliki, godziny, reguły** — od 0007 zmienia je sam właściciel w panelu → „Ustawienia” (rola `owner`). Baza pilnuje spójności: największa grupa online ≤ największy włączony stolik, a zmiana nie może unieważnić przyszłej potwierdzonej rezerwacji. Poza panelem zostaje to, czego w nim nie ma: `slot_interval_min`, `timezone`, `retention_days`, `guest_retention_months`, `inquiries` (Table Editor albo `new_restaurant.sql`).
- Stolika nie usuwaj — wyłącz go (panel albo `active = false`).
- ⚠️ Godziny otwarcia są w **dwóch miejscach**: `opening_hours` (rezerwacje, edytowane w panelu) i `index.html` strony (tabela + JSON-LD, edytuje agencja). Po zmianie w panelu popraw też stronę (TODO pkt 1: wczytywanie z bazy).
- Wyłączenie rezerwacji online (np. remont): przełącznik w „Ustawieniach” (albo `update public.restaurants set active = false where slug = '…';`) — widget pokaże telefon.

**Odebranie dostępu do panelu:**
`delete from public.staff where restaurant_id = (select id from public.restaurants where slug = '…') and user_id = (select id from auth.users where email = '…');`

**Retencja:** `pg_cron` codziennie o 03:17 UTC usuwa rezerwacje, blokady i zapytania starsze niż `settings.retention_days` danej restauracji, a historię gości po `settings.guest_retention_months` od ostatniej rezerwacji. Co godzinę (`rsaas-record-visits`) zakończone rezerwacje trafiają do historii wizyt. Sprawdzenie: `select * from cron.job;`

**Zamówienia jedzenia:** wyłączenie jednym poleceniem (strona od razu odsyła do telefonu):
`update public.order_settings set enabled = false where restaurant_id = (select id from public.restaurants where slug = '…');`
Dane zamówień (imię, telefon, adres) są kasowane po 14 dniach (zadanie `pg_cron` `rsaas-purge-orders`, 03:23 UTC); w zaszyfrowanych kopiach bazy żyją do 30 dni dłużej. Dodanie menu: sekcja „Zamówienia jedzenia” w `supabase/new_restaurant.sql`.

**Pokaz panelu z ruchem** (prezentacja u klienta): `supabase/demo_tlok.sql` w SQL Editor wgrywa ok. 200 sztucznych rezerwacji na 14 dni, gości z historią, zapytania i blokadę (żadnych maili, numery +48 999…, adresy @example.com). Gęsty tłok od dziś do wybranego dnia, ze stanami z panelu 2.0 (siedzą, spóźnieni, łączone stoliki, oczekujący): `supabase/demo_tlok_dni.sql`. Sprzątanie: `supabase/demo_tlok_usun.sql`. Nie na restauracji, która już przyjmuje prawdziwe rezerwacje.

**Blokady na stałe** (np. co roku 24–26.12): dodaje je obsługa w panelu → „Blokady”. Godziny otwarcia: właściciel w „Ustawieniach”.

**Zmiana sekretu w Pages** (np. `CRON_SECRET`) działa dopiero po nowym wdrożeniu. Commit poza watch paths zostaje w statusie „Idle” i niczego nie buduje: użyj *Retry deployment* albo zmień coś w `rsaas/`. `CRON_SECRET` musi być ten sam w Pages, w Workerze `rsaas-cron` i w GitHubie (`RSAAS_CRON_SECRET`).

**Zmiana wspólnego kodu** (`rsaas/client`, `rsaas/server`): `node --test rsaas/tests/*.test.mjs`, potem push — Pages przebudowuje wszystkie strony z `rsaas/*` w watch paths. Zmiana SQL: nowa migracja `0004_…sql`, testy na projekcie, dopiero potem push kodu, który z niej korzysta.

## Praca lokalna

`rsaas/.env.local` (w `.gitignore`): `RSAAS_DB_URL=postgresql://…` (Session pooler).

```bash
# migracje i testy SQL bez psql i bez hasła do bazy: oficjalny program Supabase
# (raz na komputer: `npx.cmd supabase login` w terminalu, robi to właściciel konta)
npx -y supabase@latest db query --remote=vjhlqymdfglqmyudvcpc --read-only "select count(*) from public.reservations"
npx -y supabase@latest db query --remote=vjhlqymdfglqmyudvcpc --yes --file rsaas/supabase/migrations/NNNN_nazwa.sql
# --yes zmienia prawdziwą bazę: tylko po zgodzie na tę migrację i gdy jest dzisiejsza kopia (Actions → RSaaS backup).
# Program nie pokazuje komunikatów `raise notice`, więc przy testach brak błędu = WSZYSTKIE TESTY OK.

# testy SQL na projekcie (rollback — niczego nie zostawiają)
psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/booking_test.sql

# wszystkie migracje i testy SQL lokalnie, bez psql i bez zdalnej bazy (tymczasowy Postgres)
node rsaas/supabase/tests/run-local.mjs

# testy Node, bez sieci
node --test rsaas/tests/*.test.mjs

# strona lokalnie
cd clients/sklepy/active/alticcio
sh build.sh && npx wrangler pages dev dist            # http://localhost:8788
node ../../../../rsaas/tests/race.mjs http://localhost:8788 2026-12-04 20:00 8 10   # wyścig — tylko na projekcie TESTOWYM, bez SMTP_* w .dev.vars
```

`.dev.vars` strony (w `.gitignore`):
```
RESTAURANT_SLUG=alticcio
SUPABASE_URL=https://<projekt>.supabase.co
SUPABASE_SECRET_KEY=sb_secret_…
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
SMTP_USER=adres@gmail.com
SMTP_PASSWORD=abcdefghijklmnop
```
Klucz Turnstile powyżej to oficjalny klucz **testowy** Cloudflare (przepuszcza każdy token); w `js/config.js` odpowiada mu `1x00000000000000000000AA`. Bez `SMTP_*` wszystko działa, tylko mail nie wychodzi.

## Ograniczenia, o których trzeba pamiętać

- Supabase Free: brak SLA. Przy awarii kalendarz pokazuje komunikat z telefonem restauracji.
- Hasło do aplikacji Google przestaje działać po zmianie hasła konta — wtedy nowe i podmiana sekretu w Cloudflare.
- RODO: zwykłe `@gmail.com` nie ma umowy powierzenia z Google — docelowo Resend z domeny agencji albo Google Workspace (TODO w `privacy.html` restauracji).
- RODO: historia wizyt i licznik niestawień — podstawa prawna i okres do potwierdzenia ze specjalistą (TODO.md pkt 0).
- Strefa czasowa widgetu i panelu: `Europe/Warsaw` (`client/format.js`). Restauracja spoza Polski wymaga zmiany.
