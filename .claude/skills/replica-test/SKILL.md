---
name: replica-test
description: >-
  RSaaS: plan testów i testy systemu rezerwacji — przypadki brzegowe, wyścigi (podwójna rezerwacja), izolacja restauracji (A nie widzi danych B), Playwright. Używaj TYLKO przy testowaniu RSaaS.
---

# replica-test

Reads the flows in `replica/recon.md`. Writes `replica/test-plan.md`,
`replica/bugs.md`, and end-to-end tests in the project (`e2e/`). Templates in
this folder: `test-plan.md`, `bug-report.md`, `e2e.example.spec.ts`.

## The rule

**Test your clone, not the original.** Never load test, fuzz, script or
hammer the original app's servers. Using the original by hand, as a normal
user, to see how it behaves is fine.

## Step 1: the plan

For every flow F01, F02... in the recon map, write:

- **Happy path**: the steps, and what the user should see at the end.
- **Edge cases** that apply. Go down this list for every flow:
  empty input, very long input, emoji and accents, two tabs at once,
  double click on submit, back button mid-flow, refresh mid-flow, slow
  network, offline, expired session, second user's data (must be invisible),
  time zones and daylight saving, mobile width, keyboard only, screen reader
  labels.
- **Negative cases**: wrong password, card declined (Stripe test card
  `4000 0000 0000 0002`), permission denied, deleted record.

Number every case: F01-H1, F01-E3, F01-N2.

## Step 2: automate what you can

Playwright, one spec per flow, against the local dev server with seed data.
Use roles and labels for selectors (`getByRole('button', { name: 'Book' })`),
never CSS classes. See `e2e.example.spec.ts`.

```bash
npm i -D @playwright/test && npx playwright install chromium
npx playwright test
```

Add to every spec: fail on console errors, fail on any 5xx response, and an
axe accessibility scan (`@axe-core/playwright`) on each screen.

## Step 3: click through the rest

What cannot be automated (emails arriving, OAuth with real providers,
payments end to end, visual glitches) gets a manual pass. If a browser tool is
available, drive the local clone with it and screenshot each step. Otherwise
give the user the checklist and wait for answers.

## Step 4: report bugs

Every bug goes in `replica/bugs.md` in the `bug-report.md` format: an ID, a
severity, exact steps, expected, actual, evidence. Severity:

| | means |
| --- | --- |
| S1 | data loss, security hole, payments wrong, core flow blocked |
| S2 | a feature broken, no workaround |
| S3 | broken with a workaround, or visibly wrong |
| S4 | cosmetic |

Only report what you reproduced. "Might be an issue" goes in a separate
"to check" list.

## Step 5: fix loop

Fix S1 and S2 first. For every fix: write the failing test first, fix, watch
it pass, keep the test. Re-run the whole suite after each batch. Update
`bugs.md` with the commit that fixed each one.

## Test złośliwego użytkownika (przed oddaniem każdego formularza)

Każde pole i każdy przycisk sprawdź tak, jakby ktoś celowo albo przez nieuwagę próbował je zepsuć.
Sprawdzaj **po stronie serwera i bazy** (zapytanie wprost, bez przeglądarki), bo przeglądarkę da się
obejść. Wzór: `rsaas/tests/malicious.test.mjs`.

- [ ] **Podwójne kliknięcie** „Zarezerwuj / Wyślij / Zapłać”: przycisk blokuje się na czas wysyłki,
      a ten sam identyfikator próby (`requestId`) daje jedną rezerwację i jeden mail.
- [ ] **Dwie karty** z tą samą aplikacją: ten sam stolik z obu naraz → jedna wygrywa, druga dostaje
      „zajęte”, nie błąd serwera. Odwołanie w jednej karcie, klik „Odwołaj” w drugiej → „już odwołana”.
- [ ] **Wolne łącze**: żądanie wisi, użytkownik klika drugi raz → nie powstaje duplikat; po przekroczeniu
      czasu widać komunikat z telefonem, nie wieczny spinner.
- [ ] **Klik zanim strona się załaduje** i **JS wyłączony**: nic się nie zapisuje „w pół”, jest `noscript`
      z telefonem; formularz bez JS wysyła się albo uczciwie odsyła do telefonu.
- [ ] **Imię**: 40, 80 i 81 znaków; `Łukasz Kowalski-Żółć`; emoji; same spacje; znak nowej linii.
- [ ] **HTML i skrypty** (`<script>`, `<img onerror>`, `"><svg onload>`) w imieniu, komentarzu i wiadomości:
      w panelu i w mailu widać je jako tekst, nic się nie wykonuje.
- [ ] **Bardzo długa wiadomość** (limit pola, limit rozmiaru żądania, 10 MB): jasna odmowa, bez błędu 500.
- [ ] **Telefon**: `600100200`, `600 100 200`, `600-100-200`, `+48 600 100 200`, `0048…`, `48600100200`,
      z nawiasami i niewidzialnymi znakami po wklejeniu z kontaktów; litery i za krótki → czytelny błąd.
- [ ] **E-mail**: `ANNA@Example.COM` i spacje na brzegach przechodzą (zapisane małymi literami);
      spacja w środku, dwa adresy, `\nBcc:` → odmowa.
- [ ] **Liczba osób**: 0, ujemna, 999, ułamek (`2.5`), tekst, puste → odmowa w API i w bazie.
- [ ] **Daty i godziny**: wczoraj, dziś po godzinach otwarcia, za rok, dzień zamknięty, blokada, zły format,
      zmiana czasu (marzec/październik).
- [ ] **Plik / zdjęcie** (jeśli formularz je przyjmuje): 10 GB i pusty plik, nie-obraz z rozszerzeniem `.jpg`,
      HEIC z iPhone’a (konwersja albo jasny komunikat), limit liczby plików.
- [ ] **Link z maila**: wejście z linku odwołanej rezerwacji, ten sam link otwarty dwa razy, link skrócony
      albo z wielkimi literami, link wysłany komuś niezalogowanemu (działa tylko dla tej jednej rezerwacji).
- [ ] **Konto / dane**: usunięcie gościa lub konta i założenie ponownie z tym samym telefonem lub mailem;
      ujemny wiek lub data urodzenia w przyszłości (jeśli pole istnieje); adres z numerem mieszkania (`12/5`, `m. 3`).
- [ ] **Obce dane**: żądanie z innego `origin`, cudzy `slug` w treści, cudzy identyfikator rezerwacji → odmowa.

## Output

`test-plan.md`, the specs, `bugs.md`, and a summary: cases run, passed,
failed, bugs by severity, fixed so far. Ship nothing with an open S1. Next:
`/replica-diff`.
