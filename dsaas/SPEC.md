# DSaaS v1: specyfikacja (Perfect Smile Bełchatów)

Autor: agent `planner` (Opus), 29.11.2026. Plan nadrzędny: zaakceptowany plan „Perfect Smile — strona + DSaaS”.

CEL: osobny moduł `dsaas/`, czyli formularz „Poproś o termin”, panel recepcji (Prośby, Pacjenci), maile (potwierdzenia, przypomnienia, prośba o opinię, przypomnienie o przeglądzie, podsumowanie miesiąca) i osobny projekt Supabase (UE). Wszystko z minimum danych o zdrowiu, na kodzie RSaaS i **bez zmian w `rsaas/`**.

## Założenia

- **Bez tabeli `visits`.** Umówiony termin jest w `appointment_requests`, a w `patients` zostaje tylko `last_visit_at` i `last_location_id`. Historia wizyt z rodzajem wizyty byłaby rejestrem leczenia (art. 9), a żadna funkcja v1 jej nie potrzebuje.
- **Pacjent powstaje dopiero przy statusie „umówiona”.** Prośby spamowe i nieumówione nigdy nie stają się pacjentami.
- **Prośba o opinię idzie tylko do osób, które zaznaczyły drugi checkbox** (niezaznaczony). Zgodnie z `templates/automations/opinie-google/rodo.md` taka prośba może być marketingiem. „Do każdego” = bez filtrowania po zadowoleniu.
- **Mail do recepcji nie zawiera danych pacjenta**, tylko lokalizację i link do panelu.
- **Rodzaj wizyty nie trafia do żadnego maila ani pliku `.ics`.**
- **Zero grantów dla `anon`.** Lokalizacje dla formularza są w `js/config.js` strony; kody muszą się zgadzać z bazą.
- **Potwierdzenie terminu z panelu idzie trasą `POST /api/confirm`** z tokenem znanym tylko obsłudze (wzorzec `/api/confirm-mail`). Wypis to strona `/wypis/#token` z przyciskiem i `POST /api/unsubscribe`, nie GET (skanery linków klikają same).
- **`layout`, `button`, `escapeHtml`, `phoneHref` są kopiowane** z `rsaas/server/confirmation-email.js:19-75` (nie są eksportowane, rsaas bez zmian).
- Maile na adresy zarezerwowane (`@example.com/.org/.net`, domeny `.test`, `.example`, `.invalid`, `.localhost`) nie wychodzą (zabezpieczenie demo).
- Całość po polsku. Strefa `Europe/Warsaw`.
- Hosting: Cloudflare Pages + Functions jak Alticcio. `wrangler.jsonc` i `.assetsignore` z szablonu Workers w `perfect-smile/` usuwamy — rolę przejmuje lista dozwolonych plików w `build.sh`.

## Do decyzji (domyślne wartości obowiązują, dopóki użytkownik nie zmieni)

1. Prośba o opinię: osobna zgoda (domyślnie) czy po opinii prawnika do wszystkich z e-mailem? (jeden warunek w `claim_review_requests` + usunięcie checkboxa)
2. Mail do recepcji: bez danych (domyślnie) czy z imieniem i telefonem?
3. Forma w mailach i formularzu: bezosobowo z „Dzień dobry, {imię}” (domyślnie).
4. Retencja (S4): prośby 90 dni, pacjent bez zgody 12 mies., ze zgodą `recall_months + 6`. Do potwierdzenia z prawnikiem.
5. Ostateczna treść zgód (S5); zmiana treści = podbicie `CONSENT_VERSION`.
6. Kanał maili dla prawdziwych pacjentów: Resend (DPA, SCC) czy SMTP w UE. Zwykły Gmail odpada.
7. Soboty w formularzu, kody i nazwy lokalizacji — z briefu.

---

## S1. Schemat SQL: `dsaas/supabase/migrations/0001_init.sql`

Nagłówek, schematy `extensions` i `private` jak `rsaas/supabase/migrations/0001_schema.sql:10-16`. Bez btree_gist. Wszystkie `text` z ograniczeniem długości. **Żadnej kolumny na wolny tekst** (note, comment, message, description, uwagi, opis, objawy).

| Tabela | Kolumny (typ, ograniczenia) |
|---|---|
| `clinics` | `id uuid pk default gen_random_uuid()`, `slug text unique` (regex i ≤40 jak 0001:26), `name text` 1–80, `notify_email text null` (regex jak 0004:22-23), `active bool default true`, `created_at` |
| `locations` | `id uuid pk`, `clinic_id → clinics on delete cascade`, `code text` (`^[a-z0-9]+(-[a-z0-9]+)*$`, ≤20), `name` 1–80, `address` ≤200 default `''`, `phone` ≤30 default `''`, `sort smallint default 0`, `active bool default true`, `unique(clinic_id, code)`, `unique(clinic_id, id)` |
| `settings` | `clinic_id pk → clinics cascade`, `timezone default 'Europe/Warsaw'`, `requests_enabled bool true`, `reminders bool true`, `review_requests bool true`, `review_delay_min smallint 120` (60–1440), `recall bool true`, `recall_months smallint 6` (3–24), `monthly_summary bool true`, `summary_hour smallint 8` (6–14), `summary_sent_for date null`, `request_retention_days smallint 90` (30–365), `patient_retention_months smallint 12` (6–36), `visit_duration_min smallint 30` (15–240), `max_open_per_phone smallint 2` (1–10), `max_requests_per_hour smallint 20` (5–200) |
| `staff` | `user_id → auth.users cascade`, `clinic_id → clinics cascade`, `created_at`, `pk(user_id, clinic_id)`, indeks na `clinic_id` |
| `patients` | `id uuid pk`, `clinic_id → clinics cascade`, `phone` (E.164 `^\+[1-9][0-9]{7,14}$`), `name` 1–80, `email null` (≤254, regex), `recall_consent_at timestamptz null`, `recall_consent_version text null` (`^[0-9a-z.-]{1,20}$`), `review_consent_at null`, `review_consent_version null`, `consent_withdrawn_at null`, `last_visit_at null`, `last_location_id uuid null`, `last_activity_at not null default now()`, `recall_sent_at null`, `review_requested_at null`, `created_at`. Ograniczenia: `unique(clinic_id, phone)`, `unique(clinic_id, id)`, `fk (clinic_id, last_location_id) → locations(clinic_id, id) on delete set null (last_location_id)` (składnia jak 0004:104-105), check `(recall_consent_at is null) = (recall_consent_version is null)` i to samo dla review, check: zgoda wymaga e-maila |
| `appointment_requests` | `id uuid pk`, `clinic_id → clinics cascade`, `request_id uuid not null unique`, `location_id uuid not null`, `visit_kind text` check in (`przeglad`, `higienizacja`, `leczenie`, `ortodoncja`, `protetyka_implanty`, `dziecko`), `preferred_days smallint[] not null default '{}'` (cardinality ≤6, `1 <= all`, `6 >= all`), `time_of_day text default 'dowolna'` check in (`rano`, `popoludnie`, `dowolna`), `patient_name` 1–80, `patient_phone` E.164, `patient_email null`, `recall_consent bool default false`, `review_consent bool default false`, `consent_version text null`, `status text default 'nowa'` check in (`nowa`, `oddzwoniono`, `umowiona`, `odbyta`, `nieumowiona`), `status_changed_at default now()`, `status_by uuid null`, `appointment_at timestamptz null`, `appointment_min smallint null` (15–240), `appointment_location_id uuid null`, `revision smallint default 0`, `patient_id uuid null`, `scheduled_at null`, `confirm_token_hash bytea unique null`, `confirmation_sent_at`, `reminder_sent_at`, `done_at`, `review_sent_at` (null), `created_at`. FK złożone: `(clinic_id, location_id)` i `(clinic_id, appointment_location_id)` → `locations(clinic_id, id)`, `(clinic_id, patient_id)` → `patients(clinic_id, id) on delete set null (patient_id)`. Checki: `status in ('umowiona','odbyta')` ⇒ `appointment_at`, `appointment_min`, `appointment_location_id` not null; `status='odbyta'` ⇒ `done_at` not null; `recall_consent or review_consent` ⇒ `patient_email` i `consent_version` not null. Indeksy: `(clinic_id, status, created_at)`, `(clinic_id, patient_phone)`, częściowy `(clinic_id, appointment_at) where status='umowiona' and reminder_sent_at is null and patient_email is not null` |
| `mail_tokens` | `token_hash bytea pk`, `clinic_id`, `patient_id`, `created_at`, `expires_at` (now() + 13 mies.), `fk (clinic_id, patient_id) → patients(clinic_id, id) on delete cascade` |

## S2. RLS i granty (koniec 0001_init.sql)

- `enable row level security` na **każdej** tabeli, potem `revoke all on <wszystkie tabele> from public, anon, authenticated`.
- Jedyny odczyt: `grant select on public.appointment_requests to authenticated` + polityka `requests_staff_read ... using (public.is_staff(clinic_id))` (Realtime sprawdza RLS; wzór 0003:25-31).
- Publikacja realtime tylko dla `appointment_requests` (blok `do` jak 0003:111-119).
- Funkcje: **po ostatnim `create function`** `revoke all on all functions in schema public from public, anon, authenticated;` i to samo dla `private`. Potem jawne granty:
  - `authenticated`: `is_staff`, `my_clinics`, wszystkie `staff_*`;
  - `service_role`: `create_request`, `claim_*`, `release_*`, `unsubscribe`;
  - `anon`: **nic**.
- Każda funkcja `security definer` ma `set search_path = ''` i pełne nazwy `public.x` / `private.x` (0002:4-5).

## S3. Funkcje

**private** (kopie z RSaaS, `restaurants` → `clinics`): `clinic_by_slug` (0002:18), `token_hash` (0002:169), `new_token` (0004:179), `time_to_min` (0004:188), `require_staff(p_slug)` (0004:370) oraz:
- `request_json(r)`: id, created_at, status, status_changed_at, location {code, name}, kind, days, time_of_day, name, phone, email, recall_consent, review_consent, appointment {date, time, end_time, starts_at, ends_at, duration, location {code, name, address, phone}} albo null, revision, confirmation_sent_at, reminder_sent_at, done_at, review_sent_at, patient_id.
- `upsert_patient(r)`: przy „umówiona”. Wstawia po `(clinic_id, patient_phone)`. Konflikt: `name` z prośby, `email = coalesce(prośba, istniejący)`. Jeśli `r.recall_consent` → zgoda = `r.created_at`, `r.consent_version`, `consent_withdrawn_at = null`; w przeciwnym razie istniejąca zgoda zostaje (nigdy cicho nie wycofywana). To samo dla review. `last_activity_at = now()`. Zwraca id.
- `purge_old_data()`: S4.

**public, obsługa (authenticated):** `is_staff(uuid)`, `my_clinics()` jak 0002:181-206. Każda `staff_*` sprawdza gabinet (`require_staff(slug)` albo `public.is_staff(clinic_id)` w WHERE). Cudzy wiersz → `not_found`.

| Funkcja | Działanie |
|---|---|
| `staff_config(p_slug)` | {clinic {name, slug}, locations [{code, name, address, phone}] aktywne wg `sort`, settings {visit_duration_min, recall_months, recall, review_requests}} |
| `staff_requests(p_slug)` | tablica `request_json`: najpierw `nowa` (od najstarszej), potem `oddzwoniono`, `umowiona` wg `appointment_at`, na końcu zamknięte wg `status_changed_at desc`, maks. 200 zamkniętych |
| `staff_set_request_status(p_id, p_status)` | przejścia: `nowa→oddzwoniono`; `nowa/oddzwoniono/umowiona→nieumowiona`; `umowiona→odbyta` tylko gdy `appointment_at <= now() + 1h` (ustawia `done_at`, u pacjenta `last_visit_at = greatest(...)`, `last_location_id`, `last_activity_at`); `oddzwoniono/nieumowiona→nowa`; `odbyta→umowiona` tylko gdy `review_sent_at is null` (`done_at = null`, `last_visit_at` = max `appointment_at` innych odbytych prośb pacjenta). Inne → `invalid_transition`. Zawsze `status_changed_at`, `status_by = auth.uid()` |
| `staff_schedule_request(p_id, p_date date, p_time text, p_location text, p_duration int)` | ze statusu nowa/oddzwoniono/umowiona/nieumowiona. Walidacja: data dziś..dziś+365, `HH:MM`, termin > now(), lokalizacja aktywna **tego** gabinetu, 15–240 min. Była `umowiona` i termin się zmienił → `revision + 1`. Zeruje `reminder_sent_at`, `confirmation_sent_at`, ustawia `scheduled_at = now()`, `patient_id = upsert_patient`. Gdy jest e-mail: nowy token (w bazie tylko skrót). Zwraca {ok, request, confirm_token albo null} |
| `staff_delete_request(p_id)` | usuwa wiersz |
| `staff_patients(p_slug, p_query)` | szukanie po fragmencie imienia albo cyfrach telefonu, maks. 100: id, name, phone, email, recall_consent_at, review_consent_at, consent_withdrawn_at, last_visit_at, last_location name. **Bez rodzaju wizyty** |
| `staff_withdraw_consent(p_patient)` | zeruje obie zgody, `consent_withdrawn_at = now()` |
| `staff_delete_patient(p_patient)` | usuwa prośby gabinetu z tym telefonem i pacjenta (tokeny kaskadowo) |

**public, serwer (service_role):**

| Funkcja | Działanie |
|---|---|
| `create_request(p_slug, p_request_id uuid, p_location text, p_kind text, p_days int[], p_time_of_day text, p_name, p_phone, p_email, p_recall_consent bool, p_review_consent bool, p_consent_version text)` | wzór 0004:911-998. Błędy: `not_found`, `disabled` (`!active` / `!requests_enabled`), `invalid`, `limit`. Idempotencja po `request_id`: cudzy gabinet → `invalid`, powtórka → `{ok, created:false}`. Walidacja w SQL wszystkich zakresów z S1, dni bez duplikatów, zgoda wymaga e-maila i wersji, lokalizacja aktywna tego gabinetu. Limity pod `pg_advisory_xact_lock(hashtextextended('dsaas-request:'||clinic_id, 0))` (S4). Zwraca {ok, created:true, request: request_json, clinic {name}, location {name, address, phone}, notify_email} |
| `claim_confirmation(p_slug, p_token)` / `release_confirmation(p_slug, p_token)` | jak 0004:1676-1712: tylko `umowiona` z e-mailem, `already_sent` za drugim razem. Payload {ok, to, name, request} |
| `claim_reminders(p_slug, p_limit)` / `release_reminder(p_slug, p_id)` | jak 0004:1718-1777: `settings.reminders`, godzina lokalna 9–21, `umowiona`, e-mail, `reminder_sent_at is null`, termin w [now+3h, now+30h], `appointment_at - scheduled_at >= 24h`, `for update skip locked`, limit 1–50 |
| `claim_review_requests(p_slug, p_limit)` / `release_review_request(p_slug, p_id)` | `settings.review_requests`, godzina 9–20, `odbyta`, `review_consent` z aktywną zgodą u pacjenta, e-mail, `review_sent_at is null`, `done_at` w [now − 3 dni, now − `review_delay_min`], u pacjenta `review_requested_at` null albo > 365 dni temu. Ustawia `review_sent_at` i `patients.review_requested_at`, wystawia token wypisu w `mail_tokens`. Item {id, to, name, token}. Release zeruje oba znaczniki |
| `claim_recalls(p_slug, p_limit)` / `release_recall(p_slug, p_patient)` | `settings.recall`, godzina 9–19, pacjent z `recall_consent_at` i e-mailem, `last_visit_at <= now − recall_months`, `last_visit_at > now − (recall_months + 3 mies.)`, `recall_sent_at` null albo `< last_visit_at`, brak przyszłej `umowiona` tego pacjenta. Ustawia `recall_sent_at`, wystawia token. Item {patient_id, to, name, months, location {name, phone}, token}. Release: `recall_sent_at = null` |
| `claim_summary(p_slug)` / `release_summary(p_slug)` | wzór 0004:1781-1848: `monthly_summary`, `notify_email`, godzina ≥ `summary_hour`, `summary_sent_for` ≠ 1. dzień poprzedniego miesiąca; ustawia go. Zwraca {due, to, month 'RRRR-MM', clinic, totals {requests, scheduled, done, not_scheduled, open}, by_location [{name, requests, scheduled, done}], mails {confirmations, reminders, reviews, recalls}, consents_active, unsubscribed}. **Tylko liczby** |
| `unsubscribe(p_slug, p_token)` | token z `mail_tokens` tego gabinetu, niewygasły: zeruje obie zgody, `consent_withdrawn_at = now()`. {ok}; ponownie {ok, already:true}; zły {ok:false, error:'not_found'}. Tokenu nie kasuje |

## S4. Retencja i limity

`pg_cron` codziennie `27 3 * * *`, zadanie `dsaas-purge` → `private.purge_old_data()` (blok `do` z kontrolą dostępności jak 0003:125-138).

| Dane | Usuwane, gdy | Dlaczego |
|---|---|---|
| prośby `odbyta`/`nieumowiona` | `status_changed_at` > `request_retention_days` (90) | wystarcza na opinię, podsumowanie i pytanie recepcji; dokumentacja jest w programie gabinetu |
| prośby `nowa`/`oddzwoniono` | `created_at` > 90 dni | porzucone |
| prośby `umowiona` | `appointment_at` > 90 dni temu | recepcja nie oznaczyła wyniku |
| pacjent bez zgody na przegląd | `last_activity_at` > `patient_retention_months` (12) i brak prośb | rozpoznanie powracającego pacjenta |
| pacjent ze zgodą | `last_activity_at` > `greatest(12, recall_months + 6)` mies. i brak prośb | przypomnienie + pół roku na reakcję |
| `mail_tokens` | `expires_at < now()` | link wypisu działa 13 mies. |

Limity: Turnstile przy każdym `/api/request`; w SQL maks. `max_open_per_phone` (2) otwartych prośb z telefonu i 2 z e-maila, `max_requests_per_hour` (20) i 100/dobę na gabinet; Cloudflare WAF `/api/*` bez `/api/cron` 10 żądań / 10 s na IP (ustawia użytkownik); rozmiar ciała `/api/request` 4096 B, `/api/confirm` i `/api/unsubscribe` 512 B.

## S5. Stałe: `dsaas/client/options.js` (bez importów)

```
CONSENT_VERSION = '2026-11-v1'
VISIT_KINDS = przeglad 'Przegląd / konsultacja' · higienizacja 'Higienizacja' · leczenie 'Leczenie' ·
              ortodoncja 'Ortodoncja' · protetyka_implanty 'Protetyka / implanty' · dziecko 'Wizyta dziecka'
DAYS = 1 'pon.' … 6 'sob.'
TIMES_OF_DAY = rano 'Rano (do 12:00)' · popoludnie 'Po południu' · dowolna 'Obojętnie'
RECALL_CONSENT_LABEL = 'Przypomnijcie mi e-mailem o przeglądzie 6 miesięcy po wizycie. Mogę się wypisać w każdej chwili.'
REVIEW_CONSENT_LABEL = 'Po wizycie możecie raz poprosić mnie e-mailem o opinię w Google.'
STATUS_LABELS = nowa 'Nowa' · oddzwoniono 'Oddzwoniono' · umowiona 'Umówiona' · odbyta 'Odbyta' · nieumowiona 'Nie umówiono'
```
Eksportuj też `KIND_CODES`, `TIME_CODES`, `kindLabel(code)`.

## S6. API: `dsaas/server/api.js`

Importy (działają w repo i w `.dsaas/`): `../../rsaas/server/http.js` (reply, readJson, verifyTurnstile, callRpc, safeEqual, methodNotAllowed, cleanName, UUID_RE, DATE_RE, TIME_RE, TOKEN_RE), `../../rsaas/server/mailer.js` (createMailer), `../../rsaas/client/phone.js`, `../../rsaas/client/email.js`, `../client/options.js`, `./emails.js`.

Router i env jak `rsaas/server/api.js:265-285`. Env: `CLINIC_SLUG`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `TURNSTILE_SECRET_KEY`, `CRON_SECRET` + kanał maili jak RSaaS. Gabinet zawsze z `env.CLINIC_SLUG`. Własność obiektu przez `Object.hasOwn`.

| Trasa | Działanie |
|---|---|
| `POST /api/request` | `parseRequest(body)` (eksport). `requestId` UUID; `location` `^[a-z0-9-]{1,20}$`; `kind` z `KIND_CODES`; `days` liczby całkowite 1–6 bez duplikatów, ≤6; `timeOfDay` z `TIME_CODES`; `name` po `cleanName` 1–80; `phone` po `normalizePhone`; `email` undefined/null/'' → null, inaczej musi przejść `normalizeEmail`; `recallConsent`/`reviewConsent` brak = false, inaczej **tylko** boolean; zgoda bez e-maila → błąd; `turnstileToken` 10–2048. Inne pola ignorowane. Kolejność: Turnstile (idempotency key = requestId) → RPC `create_request` z `p_consent_version: CONSENT_VERSION` z serwera. Kody: invalid 400, origin 403, captcha 403, limit 429, disabled 409, invalid z bazy 422, not_found 500, błąd HTTP 502. `created:false` → 200 `email:'skipped'`. Najpierw M1 (gdy `notify_email`), potem M2 (gdy e-mail). Odpowiedź `{ok:true, email:'sent'|'failed'|'skipped'}` (wzór api.js:114-172) |
| `POST /api/confirm` | `{token}` 64 hex → `claim_confirmation`; sukces: M3 z `.ics` (`revision > 0` = „nowy termin”); błąd maila: `release_confirmation`, 200 `email:'failed'`; `already_sent` 409, inny błąd 404 (wzór api.js:176-204) |
| `POST /api/unsubscribe` | `{token}` → `unsubscribe`: 200 `{ok, already?}`, 404; zły kształt → 400 bez wywołań |
| `POST /api/cron` | autoryzacja jak api.js:208-216; kolejno `claim_reminders` → M4, `claim_review_requests` → M5, `claim_recalls` → M6, `claim_summary` → M7, po `MAX_PER_RUN = 10` przez `Promise.allSettled`; błąd maila → odpowiedni `release_*`. Wynik `{ok, reminders, reviews, recalls: {sent, failed}, summary}`, 502 gdy claim zawiedzie |

Wysyłka przez jeden helper `send(mailer, msg)`: pomija adres zarezerwowany (`'skipped'`), nigdy nie loguje adresu, telefonu ani imienia — tylko id. Linki: `origin` z `readJson` albo `new URL(request.url).origin` (cron). Wypis `${origin}/wypis/#${token}`, opinia `${origin}/opinia/`, termin `${origin}/#termin`.

## S7. Maile: `dsaas/server/emails.js`

Kopie `phoneHref`, `escapeHtml`, `button`, `layout` z `rsaas/server/confirmation-email.js:19-75` (`lang` stałe `pl`). Daty: `formatLongDate`, `formatShortDate` z `../../rsaas/client/format.js`. `.ics`: `buildIcs` z `../../rsaas/server/ics.js`.

Każdy mail: tekst + HTML, wszystko escapowane, nadawca = nazwa gabinetu. **Zakazane** (test sprawdza): promocja, rabat, zniżka, gratis, darmowy, najlepszy, oferta, „%”, „5 gwiazdek”, nagroda, konkurs. Ton informacyjny, krótki, ludzki.

- **M1 do recepcji** (`requestClinicEmail`). Temat „Nowa prośba o termin: {lokalizacja}”. „W panelu czeka nowa prośba o termin.” Lokalizacja. Przycisk „Otwórz panel”. Stopka „Dane pacjenta są tylko w panelu.” **Bez imienia, telefonu, e-maila, rodzaju wizyty.**
- **M2 do pacjenta** (`requestPatientEmail`). Temat „Mamy Twoją prośbę o termin: {gabinet}”. „Dzień dobry, {imię}. Dziękujemy. Oddzwonimy, żeby ustalić termin.” Lokalizacja (nazwa, adres), preferowane dni i pora, „Wolisz od razu porozmawiać? {tel.}”. Stopka: „Jeśli to nie Ty wysłałeś formularz, zignoruj tę wiadomość. Bez rozmowy z nami wizyta nie zostanie umówiona.” Bez rodzaju wizyty.
- **M3 potwierdzenie / zmiana** (`appointmentEmail({kind:'confirmed'|'changed'})`, `appointmentIcs`). Temat „Wizyta {krótka data}, {godz.}: {gabinet}” / „Nowy termin wizyty: …”. Data długa, godzina od–do, lokalizacja z adresem, „Zmiana albo odwołanie: zadzwoń {tel.}”, „W załączniku plik do kalendarza”. `.ics`: UID `{id}@{host}`, SEQUENCE = revision, SUMMARY „Wizyta: {gabinet}”, LOCATION nazwa i adres, DESCRIPTION telefon, **bez imienia i rodzaju wizyty**, plik `wizyta.ics`.
- **M4 przypomnienie** (`appointmentEmail({kind:'reminder'})`, bez załącznika). Temat „Przypomnienie: wizyta {krótka data}, {godz.}”. Te same dane + „Jeśli nie możesz przyjść, zadzwoń {tel.}, termin przyda się komuś innemu.”
- **M5 prośba o opinię** (`reviewEmail`). Temat „Dziękujemy za wizytę w {gabinet}”. „Dzień dobry, {imię}. Jeśli masz chwilę, napisz w Google, jak było. Każda szczera opinia pomaga innym pacjentom w wyborze.” Przycisk „Napisz opinię” → `/opinia/`. „Nie będziemy o to przypominać.” Stopka „Nie chcesz takich wiadomości? Wypisz się: {link}”. Jednakowa dla wszystkich, bez pytania o zadowolenie, bez nagrody.
- **M6 przegląd** (`recallEmail`). Temat „Przypomnienie o przeglądzie: {gabinet}”. „Dzień dobry, {imię}. Przy zapisie poproszono nas o przypomnienie o przeglądzie. Od ostatniej wizyty minęło {N} miesięcy.” Przycisk „Poproś o termin” → `/#termin`, telefon lokalizacji, stopka z wypisem. Bez zachęt.
- **M7 podsumowanie** (`summaryEmail`). Temat „Podsumowanie: {miesiąc rok}”. Same liczby z S3 w punktach + link do panelu.

## S8. Klient: `dsaas/client/`

Importy rsaas: `../../rsaas/client/{phone,email,dom,format}.js`. Konfiguracja strony w `dist/js/dsaas/config.js` (dla modułów `../config.js`). Moduły testowane w Node **nie importują** `../config.js`.

- `supabase.js`: kopia `rsaas/client/supabase-client.js` (ta sama przypięta wersja), import `../config.js`.
- `request.js`: `mountRequest(root, { config, privacyUrl })`, `config` = {TURNSTILE_SITE_KEY, LOCATIONS [{code, name, phone, phoneHref}]}. Eksport czystej `validateRequest(values)` → `{errors, payload}`. Wzór UI `rsaas/client/inquiry.js`; Turnstile, `postJson`, limit 25 s: `rsaas/client/booking-api.js:8-53, 96-108`. Pola: lokalizacja (radio, wymagana, bez domyślnej), rodzaj wizyty (radio, wymagany), dni (przełączniki, opcjonalne; brak = dowolny), pora (radio, domyślnie `dowolna`), imię, telefon, e-mail („Potrzebny do potwierdzenia i przypomnień”), dwa checkboxy z S5 **niezaznaczone** (zaznaczenie bez e-maila → błąd przy e-mailu), zdanie o prywatności z linkiem, „Formularz nie służy do nagłych przypadków. Wtedy prosimy o telefon.”, Turnstile, przycisk „Poproś o termin”. **Bez textarea.** `requestId` zostaje przy powtórce po błędzie sieci (inquiry.js:125-153), przycisk zablokowany w trakcie. Ekran końcowy „Dziękujemy, {imię}. Oddzwonimy na {telefon}.” + gdy e-mail „Potwierdzenie wysłaliśmy na {e-mail}”. Błędy z telefonem wybranej lokalizacji. Klasy `dr-`, lista w komentarzu na górze (style robi główna sesja).
- `panel-api.js`: wzór `rsaas/client/panel-api.js`: auth (5-63), `isStaff` przez `my_clinics` i `CLINIC_SLUG`, kanał live (17-26) na `appointment_requests` z filtrem `clinic_id`. Metody: `config`, `requests`, `setStatus`, `schedule`, `deleteRequest`, `patients`, `withdrawConsent`, `deletePatient`, `sendConfirmation(token)` (POST `/api/confirm`), `onRequestsChange`.
- `panel.js`: `mountPanel(root, api)`. Logowanie/reset/odzyskiwanie z `rsaas/client/panel.js:30-204`, zakładki 208-260 (`#widok=prosby|pacjenci`), klasy `pn-*`.
  - **Prośby:** pigułki Nowe (licznik), Oddzwonione, Umówione, Zakończone. Wiersz: imię, telefon (tel:), e-mail, lokalizacja, rodzaj, dni i pora, kiedy wysłano, plakietki zgód. Akcje z czystej `requestActions(request, now)` (eksport, reguły S3). „Umów”/„Zmień termin”: data, godzina, lokalizacja (domyślnie wybrana przez pacjenta), czas 15/30/45/60/90/120 (domyślnie z ustawień). Po zapisie z `confirm_token` → `sendConfirmation`, komunikat „Potwierdzenie wysłane / nie wyszło / brak e-maila”. „Usuń” z potwierdzeniem. Realtime z licznikiem i podświetleniem, zegar co minutę odblokowuje „Odbyta”.
  - **Pacjenci:** wyszukiwarka, wiersz (imię, telefon, e-mail, zgody z datą, ostatnia wizyta, lokalizacja), „Wycofaj zgody”, „Usuń pacjenta” z potwierdzeniem „Usuwa dane tej osoby i jej prośby z systemu. Dokumentacja w programie gabinetu zostaje bez zmian.” **Bez notatek i edycji.**
- `unsubscribe.js`: `mountUnsubscribe(root)`. Token z `location.hash` (`^[0-9a-f]{64}$`, inaczej „Link jest niepełny”), przycisk „Wypisz mnie”, POST `/api/unsubscribe`. Wynik: „Wypisaliśmy ten adres. Nie dostaniesz już przypomnień o przeglądzie ani próśb o opinię. Wiadomości o umówionych wizytach dalej przychodzą.”

## S9. Pliki SQL obok migracji

- `supabase/new_clinic.sql`: idempotentny, wzór `rsaas/supabase/new_restaurant.sql`. Slug `perfect-smile`, nazwa „Perfect Smile”, `notify_email` null, lokalizacje `lok-1` (727 535 444) i `lok-2` (575 535 444) z nazwą i adresem `'DO UZUPEŁNIENIA'`, settings. Na początku blok `do` przerywający skrypt (`raise exception`), jeśli zostało `DO UZUPEŁNIENIA`.
- `supabase/demo_perfect_smile.sql`: nagłówek i zasady jak `rsaas/supabase/demo_tlok.sql:1-21`. ~30 prośb w obu lokalizacjach, wszystkie rodzaje i statusy, terminy dziś−14..dziś+14, ~15 pacjentów, część ze zgodami i `last_visit_at` sprzed 2–7 mies. Telefony `+48999000001…`, e-maile `imie@example.com`, `request_id` z prefiksem `de500000-`, imiona typu „Anna K.”. **Wszystkie znaczniki wysyłki = now()** (cron nic nie wyśle). Drugi raz się nie wgrywa.
- `supabase/demo_perfect_smile_usun.sql`: wzór `demo_tlok_usun.sql`; usuwa prośby `de500000-` i pacjentów `+48999%` gabinetu `perfect-smile`, kończy `select 'Demo usunięte'`.

## S10. Testy

**Node** (`node --test dsaas/tests/*.test.mjs`, bez sieci; stuby fetch i mailera jak `rsaas/tests/api.test.mjs:14-65`):
- `api.test.mjs`: router (404, 405, `__proto__`, `/api/reserve` → 404); request (dokładne argumenty RPC, `p_slug` z env, `CONSENT_VERSION` z serwera, idempotency key Turnstile; M1 bez imienia/telefonu/rodzaju w subject, text, html; M2 bez rodzaju; bez e-maila tylko M1; bez `notify_email` tylko M2; `created:false` bez maili; mapowanie kodów; Turnstile false → 403 bez RPC; brak env → 500 bez wywołań; błąd M1 → 200 `failed`, M2 i tak próbowany; @example.com → `send` nie wołany); confirm (`.ics`: UID, SEQUENCE, brak imienia i rodzaju; 409, 404, release przy błędzie maila, zły token → 400 bez wywołań); cron (401 bez i ze złym nagłówkiem, `CRON_SECRET` < 32 → 500, cztery wysyłki, linki `/opinia/`, `/wypis/#token`, `/#termin`, release przy porażce, błąd claim → 502, `due:false` → skipped); unsubscribe (200, 404, 400, 403 obcy origin); słownik zakazanych słów w M1–M7.
- `malicious.test.mjs` (lista z `.claude/skills/replica-test/SKILL.md`, wzór `rsaas/tests/malicious.test.mjs`): formaty telefonu; imię 80 tak / 81 nie, emoji tak, nowa linia → jedna linia, same zero-width → 400; HTML w imieniu dosłownie do RPC, escapowany w M2 i M3; e-mail (wielkie litery i spacje normalizowane; `\nBcc:`, dwa adresy, spacja w środku → 400; '' → null; zgoda bez e-maila → 400); `kind` ('implanty', 'PRZEGLAD', '', null, tablica, `__proto__`, `toString` → 400); `location` (wielkie litery, `../`, 21 znaków, liczba → 400); `days` ([0], [7], [1,1], [1.5], ['1'], 7 elementów, 'pon' → 400; [] → OK); zgody 'true', 1, 'yes' → 400; dodatkowe pola (`slug:'inna'`, `clinic_id`, `status:'odbyta'`, `notatka:'boli ząb'`) — zbiór kluczy RPC dokładnie oczekiwany; ciała '', '[]', 'null', '42', '{' → 400; 10 MB → 413; brak/obcy origin → 403; zły content-type → 415; podwójne wysłanie → jeden komplet maili; baza 504 → 502; tokeny (wielkie litery, 63 znaki, spacja, null → 400 bez wywołań); `bearer` małą literą / sekret ze spacją → 401.
- `sql-static.test.mjs` (czyta SQL): każda `create table public.X` ma `enable row level security`; każda funkcja public ma `grant execute`; zbiorczy revoke po ostatnim `create function`; brak `to anon`; każdy `security definer` ma `set search_path = ''`; brak zakazanych nazw kolumn; `visit_kind` dokładnie sześć kodów; w demo tylko `+48999` i `@example.com`; `pg_cron` w bloku warunkowym.
- `client.test.mjs`: `validateRequest` (zgoda bez e-maila, deduplikacja dni, telefon, brak lokalizacji i rodzaju) i `requestActions` (wszystkie przejścia S3, „Odbyta” od `appointment_at − 1h`, cofnięcie odbytej zablokowane po prośbie o opinię).
- `contract.test.mjs`: każda nazwa z `callRpc(env, '…')` w `api.js` istnieje w migracji z grantem dla `service_role`; każda z `rpc('…')` w `panel-api.js` ma grant dla `authenticated`; `KIND_CODES`, `TIME_CODES` zgodne z checkami SQL; `CONSENT_VERSION` pasuje do regexu SQL; `build.sh` istnieje i ma bezpiecznik sekretów.

**SQL** `supabase/tests/dsaas_test.sql`: jedna transakcja z `rollback`, `pg_temp.ok`, `pg_temp.as_user` jak `rsaas/supabase/tests/features_test.sql:10-25`, użytkownicy jak 80-81. Dwa gabinety `dsaas-test-a`, `-b` po dwie lokalizacje. Sekcje: (1) `create_request` — OK, idempotencja, każdy zły parametr, lokalizacja B przy slugu A, `request_id` B przy slugu A → invalid, disabled, limity telefonu/e-maila/godziny; (2) przejścia i `schedule` — pacjent dopiero przy „umówiona”, token, `revision`, reset przypomnienia, „odbyta” za wcześnie; (3) `claim_confirmation`, `already_sent`, release; (4) `claim_reminders` (okno godzin warunkowo jak RSaaS, termin umówiony < 24 h odpada); (5) `claim_review_requests` — opóźnienie, zgoda, 365 dni, release; (6) `claim_recalls` i `unsubscribe` — wycofanie, ponowne kliknięcie, token A przy slugu B → not_found; (7) `claim_summary` — liczby, drugi raz `due:false`, release; (8) **izolacja A/B** — staff A na `staff_requests(B)`, `staff_patients(B)` → forbidden; `set_status`, `schedule`, `delete_request`, `delete_patient`, `withdraw_consent` na wierszach B → not_found; `select` z `appointment_requests` jako A widzi tylko A; `anon` bez dostępu do tabel i `create_request`; `authenticated` bez `claim_*` i `create_request` (technika `set local role` z `booking_test.sql:255-308`, `features_test.sql:444-479`); (9) `purge_old_data` wg S4; (10) `staff_delete_patient` czyści prośby i tokeny. Na końcu `raise notice 'WSZYSTKIE TESTY OK'`.

## S11. Integracja strony i cron

`clients/stomatolodzy/active/perfect-smile/`:
- `build.sh` (wzór Alticcio): `ROOT=../../../..`; sprawdź `rsaas/server`, `rsaas/client`, `dsaas/server`, `dsaas/client`. `.dsaas/rsaas/{server,client}` i `.dsaas/dsaas/{server,client}` (`cp -R`). `dist/`: pliki `index.html privacy.html favicon.svg _headers robots.txt sitemap.xml` i katalogi `css js img fonts photos panel wypis opinia`, każdy przez `if [ -e ]; then cp; fi` (nie `&&` — psuje `set -e`); brak `index.html` = ostrzeżenie. `dist/js/rsaas/client/{phone,email,dom,format}.js`, `dist/js/dsaas/client/*.js`, `cp js/config.js dist/js/dsaas/config.js`. Bezpiecznik: grep `sb_secret_|service_role|TURNSTILE_SECRET|CRON_SECRET|RESEND_API_KEY` i zakaz `brief.md photos-oryginaly inspo anty-inspo supabase tests functions .dsaas .dev.vars wrangler.jsonc` w `dist/`.
- `functions/api/[[path]].js`: jak Alticcio, import `../../.dsaas/dsaas/server/api.js`, `BRAND = { accent: '#14110F', background: '#F4F6F7', tagline: '' }` z komentarzem „kolory podmienia główna sesja”.
- `js/config.js` (komentarz jak Alticcio): `CLINIC_SLUG='perfect-smile'`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (`'DO_UZUPELNIENIA'`), `TURNSTILE_SITE_KEY='1x00000000000000000000AA'` (testowy), `LOCATIONS` (lok-1, lok-2 z telefonami jak S9).
- `panel/index.html`: kopia panelu Alticcio, tytuł „Panel gabinetu: Perfect Smile”, fonty systemowe, kolory neutralne, import `../js/dsaas/client/panel.js` i `panel-api.js`.
- `wypis/index.html`: mała strona `noindex`, import `../js/dsaas/client/unsubscribe.js`.
- `_headers`: obecny + bloki `/panel`, `/panel/*`, `/wypis`, `/wypis/*` jak Alticcio `_headers:8-30`.
- `.gitignore`: dopisz `.dsaas/` i `dist/`.
- Usuń `wrangler.jsonc` i `.assetsignore`.

Strona (główna sesja): sekcja `id="termin"` z `<div id="request-app">` i modułem `mountRequest(el, { config: { TURNSTILE_SITE_KEY, LOCATIONS }, privacyUrl: 'privacy.html' })` (import `./js/config.js` i `./js/dsaas/client/request.js`) + `noscript` z telefonami; `opinia/index.html` z `templates/automations/opinie-google/hub`; akapit o formularzu w `privacy.html`.

Pages: root = folder strony, build `sh build.sh`, output `dist`, watch paths: folder strony, `rsaas/*`, `dsaas/*`.

`.github/workflows/dsaas-cron.yml`: kopia `rsaas-cron.yml`, nazwa „DSaaS cron”, `37 * * * *`, `concurrency: dsaas-cron`, `secrets.DSAAS_CRON_SECRET`, `vars.DSAAS_SITES`; bez `DSAAS_SITES` kończy się kodem 0.

## S12. RODO i bezpieczeństwo

- Fakt bycia pacjentem i rodzaj wizyty to dane o zdrowiu → brak pól tekstowych i notatek, rodzaj wizyty tylko w prośbie (90 dni), nigdy w mailach i `.ics`, osobny projekt UE.
- Wyciek klucza secret = pełny dostęp → klucz tylko w zmiennych Cloudflare, bezpiecznik w `build.sh`, nie ma go w repo.
- Przejęte konto recepcji widzi pacjentów jednego gabinetu → konto na osobę, hasło ≥ 12 znaków, rejestracja wyłączona, MFA w TODO v2.
- Formularz pozwala wysłać mail na dowolny adres → Turnstile, limity, brak wolnego tekstu, stopka „to nie Ty?”, WAF.
- Logi bez treści błędów PostgREST (`callRpc` już to zapewnia) i bez adresów, telefonów, imion.

Przed pierwszym prawdziwym pacjentem (do `dsaas/TODO.md`): umowa powierzenia (gabinet = administrator, agencja = procesor, lista podprocesorów); projekt Supabase we Frankfurcie + DPA w organizacji; DPA Cloudflare; Resend z DPA i SCC albo SMTP w UE (Gmail wykluczony), sprawdzić retencję treści w Resend; konsultacja prawna (art. 9 ust. 2 lit. h, zgody art. 6 ust. 1 lit. a + Prawo komunikacji elektronicznej, okresy S4, klauzula w `privacy.html` i przy telefonie, art. 14 ustawy o działalności leczniczej); rejestr czynności procesora (art. 30 ust. 2) i procedura naruszeń (72 h); szyfrowany backup jak `rsaas-backup.yml` albo Supabase Pro; usunięcie demo, test izolacji na produkcji, `CRON_SECRET`, Turnstile produkcyjny, WAF.

---

## Zadania dla `builder`

**ZADANIE 1: Baza danych** — równolegle z 2.
Pliki: `dsaas/supabase/migrations/0001_init.sql`, `dsaas/supabase/new_clinic.sql`, `dsaas/supabase/demo_perfect_smile.sql`, `dsaas/supabase/demo_perfect_smile_usun.sql`, `dsaas/supabase/tests/dsaas_test.sql`, `dsaas/tests/sql-static.test.mjs`. Przeczytaj S1–S4, S9, S10 (SQL + sql-static). Kolejność: tabele → private → public → RLS, granty, realtime, pg_cron; potem test SQL, demo, sprzątanie, `new_clinic.sql`, test statyczny. Kody z S5 dokładnie.
Gotowe: `node --test dsaas/tests/sql-static.test.mjs` zielony, `git diff --stat -- rsaas` puste.

**ZADANIE 2: Serwer, maile, stałe** — równolegle z 1.
Pliki: `dsaas/client/options.js`, `dsaas/server/api.js`, `dsaas/server/emails.js`, `dsaas/tests/api.test.mjs`, `dsaas/tests/malicious.test.mjs`. Przeczytaj S5–S7, S10. Eksportuj `handleApi`, `parseRequest`, funkcje maili.
Gotowe: `node --test dsaas/tests/api.test.mjs dsaas/tests/malicious.test.mjs` i `node --test rsaas/tests/*.test.mjs` zielone, `git diff --stat -- rsaas` puste.

**ZADANIE 3: Formularz, panel, wypis** — po 2.
Pliki: `dsaas/client/{supabase,request,panel,panel-api,unsubscribe}.js`, `dsaas/tests/client.test.mjs`. Przeczytaj S3 (funkcje obsługi, przejścia), S5, S6 (kody), S8.
Gotowe: `node --check` dla każdego pliku w `dsaas/client/`, `node --test dsaas/tests/client.test.mjs` zielony.

**ZADANIE 4: Podpięcie strony, cron, dokumentacja** — po 1, 2, 3.
Pliki: `clients/stomatolodzy/active/perfect-smile/{build.sh, functions/api/[[path]].js, js/config.js, panel/index.html, wypis/index.html, _headers, .gitignore}`, usunięcie `wrangler.jsonc` i `.assetsignore`, `.github/workflows/dsaas-cron.yml`, `dsaas/README.md`, `dsaas/TODO.md`, `dsaas/tests/contract.test.mjs`. Nie ruszaj `index.html`, `privacy.html`, `css/`, `opinia/`, `brief.md`, zdjęć. Przeczytaj S11, S12, S10 (contract).
Gotowe: `sh clients/stomatolodzy/active/perfect-smile/build.sh` kończy się „dist/ gotowy” (są `dist/js/dsaas/client/request.js`, `dist/js/rsaas/client/phone.js`, `dist/js/dsaas/config.js`, `.dsaas/dsaas/server/api.js`; nie ma `dist/brief.md`), `node --test dsaas/tests/*.test.mjs` i `node --test rsaas/tests/*.test.mjs` zielone, `git diff --stat -- rsaas` puste.

Wszystkie zadania: NIE uruchamiasz SQL na żadnym projekcie, NIE deployujesz, NIE pushujesz, NIE commitujesz, NIE ruszasz `rsaas/`. Żadnych sekretów ani prawdziwych danych pacjentów w plikach.

## Po wszystkim

- `node --test dsaas/tests/*.test.mjs` i `node --test rsaas/tests/*.test.mjs` zielone, `git diff --stat -- rsaas` puste.
- Reviewer (`sonnet`) + checklista `replica-test` „złośliwy użytkownik”.
- Projekt Supabase „dsaas” (Frankfurt): migracja, `dsaas_test.sql` → `WSZYSTKIE TESTY OK`, `new_clinic.sql` po uzupełnieniu adresów, konto recepcji, demo.
- Lokalnie `sh build.sh && npx wrangler pages dev dist`: prośba → M1, M2 → panel („Umów”) → M3 z `.ics` → `/api/cron` z przesuniętymi datami (M4–M7) → `/wypis/` i ponowne kliknięcie.
- `node scripts/screenshot.mjs clients/stomatolodzy/active/perfect-smile`.
