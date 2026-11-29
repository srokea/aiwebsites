# DSaaS — do zrobienia

Kolejność = priorytet.

## 1. Wdrożenie Perfect Smile (kod gotowy, każdy krok po zgodzie)

- [x] Moduł `dsaas/` (baza, serwer, maile, klient, testy Node), podpięcie strony, workflow `dsaas-cron.yml`, README
- [ ] Projekt Supabase „dsaas” (ref `nvsizkzinpewrzywtsiu`): migracja `0001_init.sql`, potem `supabase/tests/dsaas_test.sql` → `WSZYSTKIE TESTY OK`
- [ ] `new_clinic.sql`: uzupełnić pełne adresy lokalizacji (zostało „DO UZUPEŁNIENIA”, skrypt przerywa się do tego czasu)
- [ ] Wstawić klucz publishable do `clients/stomatolodzy/active/perfect-smile/js/config.js` (`DO_UZUPELNIENIA`)
- [ ] Konto recepcji (hasło min. 12 znaków, jedno konto na osobę, rejestracja wyłączona) + wpis w `staff`
- [ ] Turnstile: widget produkcyjny, podmiana klucza testowego `1x00000000000000000000AA`
- [ ] Cloudflare Pages: projekt, watch paths (`rsaas/*`, `dsaas/*`, folder strony), zmienne z `README.md`, `CRON_SECRET`
- [ ] GitHub: `DSAAS_CRON_SECRET`, `DSAAS_SITES`; pierwszy ręczny przebieg *DSaaS cron*
- [ ] WAF: rate limiting na `/api/*` bez `/api/cron` (10 żądań / 10 s na IP)
- [ ] Lokalnie `npx wrangler pages dev dist`: prośba → M1, M2 → panel („Umów”) → M3 z `.ics` → `/api/cron` z przesuniętymi datami (M4–M7) → `/wypis/` i ponowne kliknięcie
- [ ] Review (Sonnet) + lista „złośliwy użytkownik” z `replica-test`; zrzuty `node scripts/screenshot.mjs clients/stomatolodzy/active/perfect-smile`
- [ ] Opcjonalnie do pokazu: `demo_perfect_smile.sql`, sprzątanie `demo_perfect_smile_usun.sql`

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
- [ ] CSP dla `/panel` i `/wypis` + `supabase-js` lokalnie zamiast z jsDelivr (dziś bez SRI, sesja w localStorage).
- [ ] Statyczny CSS zamiast `cdn.tailwindcss.com` na stronie (wersja deweloperska, blokuje CSP).
- [ ] Cron może w rzadkim przypadku wysłać mail dwa razy (release po wyjątku SMTP po przyjęciu wiadomości) — akceptowalne dla przypomnień, opisać w README.
- [ ] Role w `staff` (właściciel / recepcja) i dziennik usunięć; MFA.
- [ ] Po domenie: `robots.txt`, `sitemap.xml`, `og:url`, `og:image`, `canonical`, `url` w JSON-LD.
