# DSaaS — Dental Software as a Service

Wspólny system „Poproś o termin” dla gabinetów stomatologicznych: formularz na stronie, panel recepcji (Prośby, Pacjenci) i maile (potwierdzenie, przypomnienie o wizycie, prośba o opinię, przypomnienie o przeglądzie, podsumowanie miesiąca). Osobny projekt Supabase (UE), kod współdzielony z RSaaS (`rsaas/` zostaje bez zmian). Pierwszy gabinet: Perfect Smile Bełchatów (`clients/stomatolodzy/active/perfect-smile`). Pełna specyfikacja: [SPEC.md](SPEC.md). Braki i kroki przed prawdziwym pacjentem: [TODO.md](TODO.md).

```
pacjent ── strona (/#termin · #request-app) ── js/dsaas/client/request.js
              └─ POST /api/request ── functions/api/[[path]].js strony → dsaas/server/api.js
                                       ├─ Turnstile (czy to człowiek)
                                       ├─ Supabase RPC create_request (klucz secret, slug ze zmiennej CLINIC_SLUG)
                                       └─ mail do recepcji (bez danych pacjenta) + mail do pacjenta
recepcja ── /panel/ ── js/dsaas/client/panel.js ── Supabase (logowanie; tabela staff + RLS, podgląd na żywo)
              └─ „Umów” → POST /api/confirm ── mail z potwierdzeniem i .ics
pacjent z maila ── /wypis/#<token> ── POST /api/unsubscribe
GitHub Actions ── co godzinę: POST /api/cron ── przypomnienia, opinie, przeglądy, podsumowanie
```

## Zasady bezpieczeństwa (nie łamać przy zmianach)

- **Gabinet wskazuje slug ze zmiennej `CLINIC_SLUG`** w Cloudflare, nigdy z treści żądania. Strona A nie zapisze prośby u gabinetu B.
- **`anon` nie ma żadnych uprawnień.** Formularz nie czyta bazy; lokalizacje są w `js/config.js` strony (kody muszą być równe `locations.code`). Zapis idzie wyłącznie przez `/api/request` z kluczem secret.
- **Minimum danych o zdrowiu.** Brak tabeli wizyt, brak pól na wolny tekst i notatek. Rodzaj wizyty jest tylko w prośbie (usuwanej po 90 dniach), nigdy w mailach ani `.ics`. Mail do recepcji nie zawiera danych pacjenta.
- **Pacjent powstaje dopiero przy statusie „umówiona”.** Prośby spamowe nigdy nie stają się pacjentami.
- **Zgody są osobne i domyślnie niezaznaczone** (przegląd, opinia). Zmiana treści zgody = nowy `CONSENT_VERSION` w `client/options.js`.
- **Obsługa widzi tylko swój gabinet** (`public.staff`, RLS, `not_found` dla cudzych wierszy).
- **Cron po sekrecie.** `/api/cron` tylko z `authorization: Bearer <CRON_SECRET>` (≥ 32 znaki). Pozostałe `/api/*` przyjmują żądania wyłącznie z własnej strony (Origin).
- **Klucza secret nie ma w repo.** Tylko zmienne Cloudflare. `build.sh` przerywa, gdy w `dist/` jest coś, co go przypomina (nazwy zmiennych z sekretami, `sb_secret_`, JWT `eyJ….eyJ…`, klucze Resend `re_…`; zwolniony jest tylko `dist/js/dsaas/client/vendor`).
- **API odpowiada tylko na domenie gabinetu.** Zmienna `SITE_HOST` (patrz niżej): żądania na `<projekt>.pages.dev` i adresy Preview dostają 403, a Turnstile musi zwrócić ten sam host.
- **Zgoda na opinię tylko świadomie.** Serwer zeruje `reviewConsent`, dopóki `REVIEW_CONSENT_ENABLED` nie jest `true` (formularz ją wtedy też pokazuje).
- **Zgoda = wersja treści.** Przeglądarka wysyła `consentVersion`; serwer przy innej niż `CONSENT_VERSION` odpowiada 409 („Formularz się zmienił — odśwież stronę…”) i niczego nie zapisuje.
- Testy SQL (`supabase/tests/dsaas_test.sql`) muszą przechodzić przed każdym wdrożeniem zmian w bazie.

## Struktura

| Ścieżka | Co |
|---|---|
| `supabase/migrations/0001_init.sql` | tabele, funkcje, RLS, granty, realtime, retencja (`pg_cron`) |
| `supabase/new_clinic.sql` | dodanie gabinetu (idempotentny; przerywa się, dopóki są wartości „DO UZUPEŁNIENIA”). Ponowne uruchomienie **nie rusza ustawień** (`settings` → `on conflict do nothing`) ani `notify_email`; z gabinetu aktualizuje tylko nazwę, z lokalizacji nazwę, adres, telefon i kolejność |
| `consent-texts/<wersja>.md` | archiwum dokładnej treści obu zgód dla każdej wersji (`CONSENT_VERSION`). Przy podbiciu wersji dodaj nowy plik, starych nie zmieniaj |
| `supabase/demo_perfect_smile.sql`, `demo_perfect_smile_usun.sql` | sztuczny ruch do pokazu panelu i sprzątanie |
| `supabase/tests/dsaas_test.sql` | logika, limity, izolacja gabinetów A/B; kończy się `rollback` i `WSZYSTKIE TESTY OK` |
| `client/` | przeglądarka: formularz, panel, wypis. `build.sh` strony kopiuje do `dist/js/dsaas/client/`; importuje `../config.js` strony |
| `client/vendor/` | `supabase-js` lokalnie (bez CDN, wersja i źródło w `vendor/README.md`); `build.sh` kopiuje do `dist/js/dsaas/client/vendor/` |
| `server/` | `/api/*` (`api.js`) i treści maili (`emails.js`); wysyłka przez `rsaas/server/mailer.js`. `build.sh` kopiuje do `.dsaas/` |
| `tests/` | testy Node bez sieci (`node --test dsaas/tests/*.test.mjs`) |
| `../.github/workflows/dsaas-cron.yml` | co godzinę `/api/cron` każdej strony |

## CSP strony

**Cloudflare Pages SUMUJE nagłówki z kilku pasujących reguł `_headers`** (dwa `Content-Security-Policy` na jednej ścieżce = oba egzekwowane, więc zawsze obowiązuje przecięcie). Reguła `/*` pasuje do wszystkiego, dlatego CSP **nie** idzie przez `/*`: każda ścieżka HTML ma dokładnie jedną regułę z CSP (`/`, `/index.html`, `/privacy`, `/privacy.html`, `/panel…`, `/wypis…`). **Nowa strona HTML (np. `/opinia/`) = nowa reguła z CSP w `_headers`.** Pilnuje tego `dsaas/tests/headers.test.mjs` (każda strona HTML ma jedną regułę; na stronie głównej i w `privacy.html` brak skryptów, stylów i atrybutów inline).

**Strona główna i `/privacy`:** `default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src https://challenges.cloudflare.com https://www.google.com; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'`. Turnstile potrzebuje `script-src` i `frame-src` na `challenges.cloudflare.com`; mapy Google (iframe) potrzebują `frame-src https://www.google.com`. Skrypty i style strony leżą w plikach (`js/site.js`, `js/form.js`, `css/site.css`, `css/privacy.css`) — nie dopisuj `<script>`, `<style>` ani `style=` w `index.html`/`privacy.html`. Po zmianie obejrzyj stronę z otwartą konsolą (`Refused to…`).

**`/panel` i `/wypis`:** `_headers` strony ustawia dla `/panel`, `/panel/*`, `/wypis`, `/wypis/*`: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`. Bez `'unsafe-inline'`: skrypty i style tych dwóch stron leżą w plikach (`panel/panel.js`, `panel/panel.css`, `wypis/wypis.js`, `wypis/wypis.css`), więc nie dopisuj tam `<script>` ani `<style>` inline ani atrybutów `style=`. **Przy nowym gabinecie** (inny projekt Supabase) podmień `<ref>` w `_headers` na host z `SUPABASE_URL` z `js/config.js` (https i wss). Turnstile nie jest potrzebny w CSP tych stron (działa tylko na stronie głównej z formularzem). Po zmianie nagłówków obejrzyj `/panel/` i `/wypis/` z otwartą konsolą (błędy CSP).

## Znane ograniczenia

- **Cron może w rzadkim przypadku wysłać mail dwa razy** (zwolnienie blokady po wyjątku SMTP po tym, jak serwer pocztowy przyjął wiadomość). Akceptowalne dla przypomnień.

## Jednorazowo: projekt Supabase „dsaas”

Projekt jest założony: ref `nvsizkzinpewrzywtsiu`, region eu-central-1 (Frankfurt), URL `https://nvsizkzinpewrzywtsiu.supabase.co`.

1. Organization → Legal Documents → zaakceptuj **DPA** (jeśli jeszcze nie).
2. Migracja `supabase/migrations/0001_init.sql`, cała, jednym uruchomieniem. Dwa sposoby:
   - SQL Editor w panelu Supabase (wklej plik, Run),
   - Management API: `POST https://api.supabase.com/v1/projects/nvsizkzinpewrzywtsiu/database/query` z nagłówkiem `Authorization: Bearer <token>` i ciałem `{"query": "<SQL>"}`. Token dostępowy leży w `secrets/.env` (poza repo, nigdy w plikach repo).
3. `supabase/tests/dsaas_test.sql` → musi pojawić się `WSZYSTKIE TESTY OK` (kończy się `rollback`, nic nie zostaje w bazie).
4. **Authentication → Sign In / Providers:** wyłącz *Allow new users to sign up*. Provider *Email* zostaw.
   **Authentication → Passwords** (Sign In / Providers → Password): *Minimum password length* = **12**, włącz *Prevent use of leaked passwords* (*leaked password protection*), jeśli dostępne w planie.
5. **Authentication → SMTP Settings:** własne SMTP, żeby mail z resetem hasła wychodził z domeny agencji.
6. **Authentication → URL Configuration:** do *Redirect URLs* dopisz `https://<domena>/panel/`.
7. **Project Settings → API Keys:** *Project URL*, klucz **publishable** (do `js/config.js`) i klucz **secret** (tylko do Cloudflare).
8. Backup: patrz [TODO.md](TODO.md) (Supabase Free nie robi kopii).

## Nowy gabinet

Od gabinetu: pełna nazwa i adres każdej lokalizacji, telefony, adres recepcji na powiadomienia (`notify_email`, opcjonalnie), e-mail kont recepcji, godziny, treść klauzuli informacyjnej (do `privacy.html`).

1. Skopiuj `supabase/new_clinic.sql`, zmień slug i dane, uruchom (w SQL Editor albo przez Management API).
2. Konto recepcji: Authentication → Users → *Add user* (e-mail, hasło **min. 12 znaków**, *Auto Confirm*), jedno konto na osobę. Potem:
   ```sql
   insert into public.staff (user_id, clinic_id)
   select u.id, c.id from auth.users u, public.clinics c
   where u.email = 'recepcja@example.com' and c.slug = '<slug>';
   ```
3. Turnstile: Dashboard → Turnstile → *Add widget*, hostnames `<domena>` (na czas prób dodatkowo `<projekt>.pages.dev`), tryb **Managed**. Klucz publiczny do `TURNSTILE_SITE_KEY` w `js/config.js`, sekret do Cloudflare. **Po podpięciu domeny usuń `pages.dev` z hostnames widgetu** i ustaw `SITE_HOST` (krok 5).
4. Strona: z Perfect Smile skopiuj `build.sh`, `functions/api/[[path]].js`, `js/config.js`, `panel/index.html`, `wypis/index.html`, `_headers`, `.gitignore`. W `config.js`: `CLINIC_SLUG`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TURNSTILE_SITE_KEY`, `LOCATIONS` (kody jak w bazie). W `functions/api/[[path]].js`: `BRAND` (kolor akcentu, tło). Na stronie: sekcja `id="termin"` z `<div id="request-app">` i `mountRequest(el, { config: { TURNSTILE_SITE_KEY, LOCATIONS }, privacyUrl: 'privacy.html' })`, `noscript` z telefonami, strona `opinia/` i akapit o formularzu w `privacy.html`.
5. Cloudflare Pages, projekt z repo:

   | Ustawienie | Wartość |
   |---|---|
   | Root directory | `clients/stomatolodzy/active/<klient>` |
   | Build command | `sh build.sh` |
   | Build output directory | `dist` |
   | Build watch paths (Include) | `clients/stomatolodzy/active/<klient>/*`, `rsaas/*`, `dsaas/*` |

   *Settings → Variables and Secrets* (Production **i** Preview, typ **Secret**):

   | Nazwa | Wartość |
   |---|---|
   | `CLINIC_SLUG` | slug z kroku 1 |
   | `SUPABASE_URL` | `https://nvsizkzinpewrzywtsiu.supabase.co` |
   | `SUPABASE_SECRET_KEY` | `sb_secret_…` |
   | `TURNSTILE_SECRET_KEY` | sekret widgetu |
   | `RESEND_API_KEY`, `MAIL_FROM`, `REPLY_TO` | kanał maili (albo SMTP: `SMTP_USER`, `SMTP_PASSWORD`; zasady jak w `rsaas/README.md`). Dla prawdziwych pacjentów: Resend z DPA albo SMTP w UE, zwykły Gmail odpada |
   | `CRON_SECRET` | ten sam co `DSAAS_CRON_SECRET` w GitHubie (≥ 32 losowe znaki) |
   | `SITE_HOST` | domena strony bez `https://`, np. `perfectsmile.pl` (kilka: po przecinku, np. z `www.`). **Ustaw po podpięciu domeny.** Ustawiona: `/api/*` na innym hoście niż ta domena (poza `localhost`/`127.0.0.1` dla lokalnego wrangler) → 403, a Turnstile musi zwrócić ten sam `hostname`. Nieustawiona: bez ograniczenia (RSaaS tak działa) |
   | `SITE_URL` | pełny adres strony, np. `https://perfectsmile.pl`. Z niego powstają linki w mailach z crona (wypis, „Poproś o termin”, panel). Bez niej API bierze host żądania, czyli GitHuba/crona, i zapisuje ostrzeżenie w logu |
   | `REVIEW_CONSENT_ENABLED` | `true` dopiero, gdy jest strona `/opinia/` i `REVIEW_CONSENT = true` w `js/config.js`. Bez niej serwer nie zapisuje zgody na opinię, nawet gdy ktoś wyśle ją wprost do API |

   GitHub → Settings → Secrets and variables → Actions: secret `DSAAS_CRON_SECRET`, variable `DSAAS_SITES` (adresy stron oddzielone spacją; po ustawieniu `SITE_HOST` wpisz domenę, nie `pages.dev`). Bez nich nie wyjdą przypomnienia ani podsumowanie.

   **Preview i `pages.dev`:** *Settings → Variables and Secrets* ma osobne zakładki Production i Preview. W **Preview nie wpisuj sekretów produkcyjnych** (`SUPABASE_SECRET_KEY`, `RESEND_API_KEY`/`SMTP_*`, `TURNSTILE_SECRET_KEY`, `CRON_SECRET`) — bez nich funkcje Preview odpowiadają 500 i nie dotkną prawdziwej bazy ani poczty. Chcesz testować na Preview: osobny projekt Supabase i testowy klucz Turnstile, nigdy dane pacjentów. Dodatkowo (opcjonalnie) Cloudflare Access na `*.pages.dev` (Pages → Settings → General → *Enable access policy*), żeby adres techniczny widział tylko zespół.
6. Security → WAF → *Rate limiting rules*: `/api/*` bez `/api/cron`, np. 10 żądań / 10 s na IP → Block.
7. [Sprawdzenie po wdrożeniu](#sprawdzenie-po-wdrożeniu).

Lokalnie: w folderze strony `.dev.vars` z zmiennymi z tabeli (bez `SITE_HOST`; plik jest w `.gitignore`), potem `sh build.sh && npx wrangler pages dev dist`. Lokalnie działa tylko testowy klucz Turnstile `1x00000000000000000000AA`. Maile na adresy `@example.com/.org/.net` i domeny `.test`, `.example`, `.invalid`, `.localhost` nie wychodzą (zabezpieczenie demo).

## Sprawdzenie po wdrożeniu

- [ ] Formularz: wysyłka prośby z e-mailem → „Dziękujemy… Potwierdzenie wysłaliśmy na …”; do recepcji przychodzi mail **bez** danych pacjenta, do pacjenta mail bez rodzaju wizyty
- [ ] Prośba bez e-maila → tylko mail do recepcji; zgoda zaznaczona bez e-maila → błąd przy e-mailu
- [ ] Panel: prośba pojawia się na żywo (licznik „Nowe”); „Umów” → mail z potwierdzeniem i `wizyta.ics` (bez imienia i rodzaju wizyty); „Zmień termin” → mail „Nowy termin”
- [ ] Pacjent pojawia się w „Pacjenci” dopiero po „Umów”; „Wycofaj zgody” i „Usuń pacjenta” działają
- [ ] GitHub → Actions → *DSaaS cron* → *Run workflow* → w logu `HTTP 200`
- [ ] `/wypis/#<token>` → „Wypisz mnie” → komunikat; drugie kliknięcie → „Adres jest już wypisany”
- [ ] Konto recepcji innego gabinetu na tym `/panel/` → „brak dostępu”
- [ ] `GET /api/request` → `405`; `POST /api/cron` bez nagłówka → `401`
- [ ] `/brief.md`, `/.dsaas/dsaas/server/api.js`, `/functions/api/[[path]].js` → nie pokazują treści
- [ ] `https://<projekt>.pages.dev/api/request` (POST z Origin tego adresu) → `403`; strona z domeny działa normalnie
- [ ] `curl -sI https://<domena>/` i `/privacy`: dokładnie jeden `content-security-policy` (z `challenges.cloudflare.com`); w konsoli strony głównej brak `Refused to…`, formularz pokazuje widget Turnstile i mapy się ładują
- [ ] Nagłówki `/panel/` i `/wypis/`: `x-robots-tag: noindex`, `content-security-policy` z `default-src 'self'; script-src 'self'; …; frame-ancestors 'none'` (pełna treść w `_headers` strony); w konsoli przeglądarki na `/panel/` i `/wypis/` brak błędów CSP
- [ ] Usuń dane testowe (panel: „Usuń”, „Usuń pacjenta”) albo `demo_perfect_smile_usun.sql`

## Codzienne utrzymanie

- **Lokalizacje i ustawienia:** Supabase → Table Editor: `locations`, `settings` (filtr po `clinic_id`) albo zwykły `update public.settings …` (`new_clinic.sql` uruchomiony ponownie ustawień **nie zmienia**; lokalizacje tak). Limity: `max_open_per_phone`, `max_open_per_email` (otwarte prośby z jednej osoby → komunikat „Przyjęliśmy już kilka próśb…”) oraz `max_requests_per_hour`, `max_requests_per_day` (limit całego gabinetu → komunikat „Formularz chwilowo przeciążony — prosimy zadzwonić: …”). Zmieniając `code`, zmień go też w `LOCATIONS` w `js/config.js`.
- **Wyłączenie formularza** (np. urlop): `update public.settings set requests_enabled = false where clinic_id = (select id from public.clinics where slug = '…');` — formularz pokaże telefony.
- **Odebranie dostępu do panelu:** `delete from public.staff where clinic_id = (select id from public.clinics where slug = '…') and user_id = (select id from auth.users where email = '…');`
- **Retencja:** `pg_cron` codziennie o 03:27 UTC (`dsaas-purge`) usuwa prośby po 90 dniach, pacjentów po 12 miesiącach bez aktywności (ze zgodą na przegląd: `recall_months + 6`) i wygasłe tokeny wypisu. Sprawdzenie: `select * from cron.job;`. Okresy do potwierdzenia z prawnikiem.
- **Zmiana treści zgód:** podbij `CONSENT_VERSION` w `client/options.js` (stare zgody zostają z dawną wersją) i dodaj `consent-texts/<nowa wersja>.md` z dokładną treścią obu etykiet; starych plików nie zmieniaj. Otwarte w przeglądarce strony ze starą wersją dostaną 409 i poproszą o odświeżenie.
