# DSaaS — do zrobienia

Kolejność = priorytet.

## 1. Wdrożenie Perfect Smile (kod gotowy, każdy krok po zgodzie)

- [x] Moduł `dsaas/` (baza, serwer, maile, klient, testy Node), podpięcie strony, workflow `dsaas-cron.yml`, README
- [x] Projekt Supabase „dsaas” (ref `nvsizkzinpewrzywtsiu`): migracja `0001_init.sql`, potem `supabase/tests/dsaas_test.sql` → `WSZYSTKIE TESTY OK`
  - 10.12: 0001 stała tam w wersji sprzed 9.12 (z danymi demo) → dopisana i uruchomiona `0002_limits.sql`; `dsaas_test.sql` OK na produkcji. Nowa baza: 0001 + 0002 (0002 nic wtedy nie zmienia).
- [ ] `new_clinic.sql`: uzupełnić pełne adresy lokalizacji (zostało „DO UZUPEŁNIENIA”, skrypt przerywa się do tego czasu)
- [ ] Wstawić klucz publishable do `clients/stomatolodzy/active/perfect-smile/js/config.js` (`DO_UZUPELNIENIA`)
- [ ] Konto recepcji (hasło min. 12 znaków, jedno konto na osobę, rejestracja wyłączona) + wpis w `staff`
- [ ] Turnstile: widget produkcyjny, podmiana klucza testowego `1x00000000000000000000AA`
- [ ] Cloudflare Pages: projekt, watch paths (`rsaas/*`, `dsaas/*`, folder strony), zmienne z `README.md`, `CRON_SECRET`
- [ ] GitHub: `DSAAS_CRON_SECRET`, `DSAAS_SITES`; pierwszy ręczny przebieg *DSaaS cron*
- [ ] WAF: rate limiting na `/api/*` bez `/api/cron` (10 żądań / 10 s na IP)
- [ ] Na prawdziwym Supabase (lokalnie `npx wrangler pages dev dist` albo po wdrożeniu): prośba → M1, M2 → panel („Umów”) → M3 z `.ics` → `/api/cron` z przesuniętymi datami (M4–M7) → `/wypis/` i ponowne kliknięcie. Bez prawdziwej bazy tego nie da się sprawdzić (zob. „Sprawdzone lokalnie 9.12”)
- [ ] Review (Sonnet) + lista „złośliwy użytkownik” z `replica-test`; zrzuty `node scripts/screenshot.mjs clients/stomatolodzy/active/perfect-smile`
- [ ] Opcjonalnie do pokazu: `demo_perfect_smile.sql`, sprzątanie `demo_perfect_smile_usun.sql`

## Sprawdzone lokalnie 9.12 (bez prawdziwego Supabase)

- [x] Baza: Postgres 17 z atrapami Supabase (role `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`, pusta publikacja `supabase_realtime`; bez `pg_cron`, migracja sama to pomija) → `0001_init.sql` przechodzi, `dsaas_test.sql` kończy się `WSZYSTKIE TESTY OK`. Atrapy nie pokrywają: prawdziwego `pg_cron`, realtime, PostgREST/RLS przez API Supabase (testy używają ról i `request.jwt.claims`).
- [x] `node --test dsaas/tests/*.test.mjs`: 75 ok. `sh build.sh` przechodzi.
- [x] `wrangler pages dev dist` z atrapami zmiennych: strona główna, `/panel/` (ekran logowania), `/wypis/` (bez tokenu i z krótkim tokenem: komunikat „Link jest niepełny”; z 64-znakowym: przycisk „Wypisz mnie”), `/privacy.html`: zero błędów konsoli, zero naruszeń CSP. Nagłówek CSP na `/panel/` obecny.
- [x] API bez bazy: `GET /api/request` 405; POST bez Origin lub z obcym 403; puste ciało, nie-JSON, złośliwy JSON 400; ciało 10 kB 413; poprawny kształt z testowym Turnstile i niedostępną bazą 502 `{"error":"server"}`; `/api/confirm` bez Origin 403; `/api/cron` bez/ze złym sekretem 401. Żadnego 500, stack trace'a ani zmiennych w odpowiedziach i w logu.
- [x] Formularz „Prośba o termin” renderuje się (zrzut `dist/`). Pusta karta na zrzutach `scripts/screenshot.mjs clients/stomatolodzy/active/perfect-smile` wynika z tego, że skrypt serwuje folder źródłowy, w którym nie ma `js/dsaas/` (powstaje w `dist/` po `build.sh`). Zrzuty robić na `.../perfect-smile/dist` po `sh build.sh`.
- [ ] Do sprawdzenia dopiero na prawdziwym Supabase: ścieżka M1–M7 z maili, logowanie recepcji (Auth, reset hasła, rejestracja wyłączona), podgląd na żywo (realtime), RLS przez API (konto z innego gabinetu), `pg_cron` (`select * from cron.job;`), CSP na `/panel/` z prawdziwym połączeniem do `*.supabase.co` i `wss://` (realtime), Turnstile na prawdziwej domenie.
- [ ] Klucz `TURNSTILE_SITE_KEY` w `js/config.js` to prawdziwy klucz widgetu `0x4AAAAAAGYZUvamJpuSYOwr` (komentarz w pliku już to mówi). Na `localhost` widget kończy błędem 110200 i formularz pokazuje „Nie udało się uruchomić zabezpieczenia”; do prób lokalnych tymczasowo wpisać testowy `1x00000000000000000000AA`. Przed produkcją: hostnames widgetu = domena (bez `pages.dev`).

## 2. Przed pierwszym prawdziwym pacjentem (RODO)

Dane o zdrowiu (art. 9): sam fakt bycia pacjentem i rodzaj wizyty. Bez poniższego nie przyjmujemy prawdziwych zgłoszeń.

- [ ] Umowa powierzenia: gabinet = administrator, agencja = procesor, lista podprocesorów (Supabase, Cloudflare, Resend/SMTP, GitHub)
- [ ] Projekt Supabase we Frankfurcie + DPA zaakceptowane w organizacji
- [ ] DPA Cloudflare
- [ ] Kanał maili: Resend z DPA i SCC albo SMTP w UE (Gmail wykluczony); sprawdzić retencję treści maili w Resend
- [ ] Konsultacja prawna: art. 9 ust. 2 lit. h, zgody art. 6 ust. 1 lit. a + Prawo komunikacji elektronicznej, okresy retencji (90 dni prośby, 12 mies. pacjent bez zgody, `recall_months + 6` ze zgodą), klauzula w `privacy.html` i przy telefonie, art. 14 ustawy o działalności leczniczej
- [ ] Ostateczna treść zgód (`RECALL_CONSENT_LABEL`, `REVIEW_CONSENT_LABEL`); zmiana = podbicie `CONSENT_VERSION`
- [ ] Rejestr czynności przetwarzania procesora (art. 30 ust. 2) i procedura naruszeń (zgłoszenie w 72 h)
- [ ] Szyfrowany backup (jak `.github/workflows/rsaas-backup.yml`) albo Supabase Pro; przywrócić próbnie do pustego projektu
- [ ] Usunąć dane demo, zrobić test izolacji dwóch gabinetów na produkcji (jak `rsaas/TODO.md` pkt 4), wymienić `CRON_SECRET`, Turnstile produkcyjny, WAF
- [ ] Decyzje z SPEC.md „Do decyzji”: prośba o opinię (osobna zgoda czy po opinii prawnika do wszystkich z e-mailem), dane w mailu do recepcji, forma w mailach, soboty w formularzu

## 3. Później (v2)

- [ ] MFA dla kont recepcji (przejęte konto widzi pacjentów jednego gabinetu)
- [ ] Drugi gabinet: nowy `new_clinic.sql`, test izolacji A/B na produkcji
- [ ] Rozważyć przypomnienia SMS (osobna zgoda, koszt, dodatkowy podprocesor)

## Z review 29.11.2026 (Sonnet) — do zrobienia

**Przed publikacją dla prawdziwych pacjentów (poza tym, co wyżej):**
- [ ] Turnstile produkcyjny (dziś testowy `1x000…AA` przepuszcza każdego) + `TURNSTILE_SECRET_KEY` w Pages + reguła WAF rate limit na `/api/request` (limit na IP).
- [ ] Strona `/opinia/` z linkami do obu wizytówek Google → wtedy `REVIEW_CONSENT = true` w `js/config.js` strony i `review_requests = true` w `settings`. Dziś wyłączone (zgoda ukryta w formularzu, cron nie wysyła).
- [ ] Nie ustawiać `SMTP_*` (Gmail) dla gabinetu — tylko Resend z DPA albo SMTP w UE.
- [ ] Recepcja potwierdza adres e-mail pacjenta przy oddzwonieniu (zgody zapisują się dla adresu podanego w formularzu); docelowo double opt-in dla zgód. Mail po formularzu (M2) celowo bez imienia — nie przenosi tekstu nadawcy na niezweryfikowany adres.
- [ ] `privacy.html`: odbiorcy danych (Supabase, Resend, Cloudflare), procesor, umowa powierzenia; potwierdzić nazwę i NIP administratora; usunąć ramkę „Do uzupełnienia”.
- [ ] Usunąć link „Panel gabinetu” ze stopki strony (dziś jest na potrzeby pokazu).
- [ ] Wyłączona rejestracja w Supabase Auth (Authentication → Sign In / Providers → Allow new users to sign up = off).

**Później:**
- [x] CSP dla `/panel` i `/wypis` + `supabase-js` lokalnie zamiast z jsDelivr (`dsaas/client/vendor/`, `_headers` strony; do obejrzenia w przeglądarce po wdrożeniu).
- [x] Statyczny CSS zamiast `cdn.tailwindcss.com` na stronie (`css/tw.css`; zrzuty przed/po identyczne). Zostaje: tekst w `privacy.html` nadal opisuje CDN Tailwinda.
- [x] Cron może w rzadkim przypadku wysłać mail dwa razy (release po wyjątku SMTP po przyjęciu wiadomości) — akceptowalne dla przypomnień, opisane w README.
- [ ] Role w `staff` (właściciel / recepcja) i dziennik usunięć; MFA.
- [ ] Po domenie: `robots.txt`, `sitemap.xml`, `og:url`, `og:image`, `canonical`, `url` w JSON-LD.

## Z review 9.12.2026 (Sonnet) — poprawki w kodzie zrobione, zostaje wdrożenie

Zrobione w repo (testy Node dsaas + rsaas, test SQL na lokalnym Postgresie 17, build, zrzuty strony przed/po identyczne, konsola bez naruszeń CSP):
- [x] `SITE_HOST`: `handleApi` odrzuca (403) inny host niż domena (poza `localhost`/`127.0.0.1`), `verifyTurnstile` sprawdza `hostname` (zmiana w `rsaas/server/http.js` wstecznie zgodna: bez `SITE_HOST` działa jak dotąd). README: hostnames Turnstile, Preview bez sekretów produkcyjnych, Cloudflare Access na pages.dev.
- [x] `SITE_URL`: linki w mailach z crona (M5, M6, M7) i link do panelu w mailu do recepcji z tej zmiennej; bez niej fallback na host żądania + ostrzeżenie w logu. Komentarz w `dsaas-cron.yml`.
- [x] `REVIEW_CONSENT_ENABLED` (domyślnie wyłączone): serwer zeruje `reviewConsent`.
- [x] `consentVersion` z klienta; rozbieżność → 409 i komunikat po polsku w formularzu; archiwum `dsaas/consent-texts/2026-11-v1.md` (+ zasada w README, test pilnuje zgodności z `options.js`).
- [x] `build.sh`: bezpiecznik łapie JWT, `re_…`, `SUPABASE_SECRET_KEY`, `SMTP_PASSWORD`; wyjątek tylko dla `dist/js/dsaas/client/vendor`. Sprawdzone na podrzuconych próbkach w kopii poza repo.
- [x] `new_clinic.sql`: ponowne uruchomienie nie kasuje ustawień ani `notify_email` (sprawdzone na bazie).
- [x] README: hasło min. 12 znaków + leaked password protection.
- [x] Limit gabinetu osobnym kodem `busy` („Formularz chwilowo przeciążony — prosimy zadzwonić: …”); `max_requests_per_day` (100) i `max_open_per_email` (2) w `settings`. Poprawiona została migracja `0001_init.sql` bezpośrednio (projekt produkcyjny nie ma jeszcze żadnej migracji).
- [x] `readJson`: odrzut po `content-length` i czytanie strumienia z limitem (413).
- [x] CSP strony głównej i `/privacy` (jedna reguła CSP na ścieżkę, bez `/*`); skrypty i style inline przeniesione do `js/site.js`, `js/form.js`, `css/site.css`, `css/privacy.css`; test `dsaas/tests/headers.test.mjs`. W `frame-src` dodane też `https://www.google.com` (mapy w iframe), bez tego mapy by znikły.
- [x] Komentarz przy `TURNSTILE_SITE_KEY` poprawiony.

**Zostaje na wdrożeniu (ręcznie, panele Cloudflare / Supabase / GitHub):**
- [ ] Pages (Production): `SITE_HOST` = domena (po podpięciu domeny), `SITE_URL` = `https://<domena>`; `REVIEW_CONSENT_ENABLED` zostaw nieustawione do czasu `/opinia/`.
- [ ] Pages (Preview): bez sekretów produkcyjnych; opcjonalnie Cloudflare Access na `*.pages.dev`.
- [ ] Turnstile: po podpięciu domeny usunąć `pages.dev` z hostnames widgetu.
- [ ] GitHub: `DSAAS_SITES` = adres domeny (nie `pages.dev`), gdy `SITE_HOST` ustawiony.
- [ ] Supabase: Authentication → Passwords: min. długość 12 + leaked password protection (jeśli dostępne w planie); uruchomić zmienioną `0001_init.sql` (pierwsza migracja projektu) i `dsaas_test.sql`.
- [ ] Po wdrożeniu: pozycje z README „Sprawdzenie po wdrożeniu” (403 na pages.dev, jeden nagłówek CSP na `/` i `/privacy`, widget Turnstile na prawdziwej domenie i konsola bez `Refused to…`; ramka widgetu Turnstile i mapy nie dały się sprawdzić na localhost przy kluczu 110200).
- [ ] Nowa strona HTML (np. `/opinia/`) wymaga własnej reguły CSP w `_headers` (test `headers.test.mjs` to wyłapie).
