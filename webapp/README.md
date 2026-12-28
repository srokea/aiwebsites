# MMates (webapp)

Wewnętrzna aplikacja Nikodema i Sylwestra: Cold Call, karty NFC, kalendarz, klienci, kasa i Baza (strony klientów, pomysły, dokumenty). Jak z niej korzystać: `content/samouczek.md`, w apce **Baza → Samouczek**.

## Uruchomienie

```bash
npm install
npm start          # http://localhost:3000
npm run dev        # to samo, z auto-restartem po zmianie plików
```

Baza to plik SQLite w `data/coldcall.db`, tworzony automatycznie przy pierwszym starcie. Brakujące kolumny dokładają się same przy kolejnych startach (`addColumnIfMissing` w `server/db.js`), więc aktualizacja kodu nie wymaga ruszania danych.

> Uwaga (Windows/PowerShell): jeśli `npm start` zwraca błąd o zablokowanych skryptach, użyj `node server/index.js` albo raz wykonaj `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Struktura

```
server/
  constants.js    # JEDYNE źródło prawdy dla list wyboru i kolorów (front pobiera je przez /api/meta)
  leadStatus.js   # reguła "kiedy lead liczy się jako zadzwoniony"
  csvImport.js    # elastyczne mapowanie kolumn CSV + wykrywanie tagów/URL z notatek
  apps.js         # podział klientów i pieniędzy na aplikacje (Cold Call / Karty NFC / Restauracje / Inne)
  db.js           # SQLite + proste migracje kolumn
  routes/         # API; baza.js = strony klientów, pomysły, dokumenty .md
  scriptsData/    # treść scheme rozmowy per nisza
content/          # strony.json (portfolio w Bazie) i samouczek.md
public/           # frontend: czysty HTML/CSS/JS, bez frameworka
data/             # plik bazy (gitignored)
```

**Dodanie nowej opcji** (status, dzwoniący, kolor niszy, etap budowy strony, treść SMS-a potwierdzającego) = edycja `server/constants.js`. Frontend podciągnie ją sam, a walidacja w API zacznie ją akceptować — nie trzeba dotykać żadnego innego pliku.

## Import CSV

Pierwszy wiersz pliku to nagłówki. Nazwy kolumn dopasowują się automatycznie — najpierw dokładnym dopasowaniem, potem "nagłówek zawiera alias" (dlatego łapie też warianty typu `Jakość biznesu (1-5)` czy `Termin Google Meet (w)`).

Przy imporcie dodatkowo:
- notatki scrapera trafiają do osobnego pola (widoczne jako dymek przy nazwie firmy), a kolumna **Notatki** zostaje pusta do ręcznego użytku;
- z treści notatek wykrywane są tagi platform (`IG`, `FB`, `Booksy`, `YouTube`) — z obsługą przeczeń, więc „brak FB" nie zaznaczy taga;
- wartości, które nie pasują do zamkniętej listy (np. `Odebrał? = "Zamknięte"` przy rozjechanych kolumnach) **nie trafiają do bazy** — lądują w notatkach, żeby nie psuć statystyk.

Kolumna `Sprawdzone` (`claude`, `niepewne`, `ręcznie`) ustawia znaczek przy social mediach: żółty, szare kółko albo niebieski. Niebieski, czyli ręczna poprawka w aplikacji, zawsze wygrywa. Pliki robi `scripts/leady.mjs` (komenda `/leads`, opis w `leads/README.md`).

Plik można wgrać na dwa sposoby: przy zakładaniu niszy albo do istniejącej (Ustawienia niszy → „Dołóż leady z pliku CSV”, `POST /api/niches/:slug/import`). Przy dokładaniu firmy, które już są w aplikacji (ten sam numer w dowolnej niszy albo ta sama nazwa i miasto), są pomijane i nic się w nich nie zmienia.

## Kiedy lead liczy się jako "zadzwoniony"

Definicja siedzi w jednym miejscu (`server/leadStatus.js`) i obowiązuje tak samo przy imporcie, jak i przy ręcznej edycji:

> był kontakt (przypisany dzwoniący **lub** ustawione „Odebrał?") **i** status nie jest jednym z zawieszonych.

Zawieszone = `Oczekiwanie` i `Poczta` — czekają na kolejny telefon, więc zostają w „do zrobienia". Pozostałe statusy (`Dopięte`, `Google Meet`, `SMS`, `Nie`) zamykają temat.

## Karty opinii: licznik skanów i kliknięć

Worker (`cloudflare-worker/review-card.js`) zapisuje każde wejście i kliknięcie w KV pod kluczem
`stat:<slug>`. Panel `/reviews.html` pobiera liczby najwyżej raz na minutę i pokazuje sumę oraz
ostatnie 7 dni (po najechaniu). Worker wdrażamy z repo: `cd webapp/cloudflare-worker && npx wrangler deploy` (konfiguracja
w `wrangler.jsonc`), nie przez wklejanie kodu w panelu. Podglądy linków
w komunikatorach i boty nie są liczone.

## Kalendarz iCloud (Meety i przypomnienia → iPhone)

Każdy podpina **swój** kalendarz: avatar w prawym górnym rogu → Profil → „Kalendarz iCloud” (albo przycisk „Połącz z iCloud” na `/kalendarz.html`, albo podpowiedź w kalendarzyku wyboru terminu).

- **Parowanie:** Apple ID + **hasło do aplikacji** (account.apple.com → Logowanie i bezpieczeństwo → Hasła do aplikacji). Zwykłe hasło do Apple ID nie przejdzie (iCloud odda 401). Potem wybór kalendarza — domyślnie appka tworzy osobny „Cold Call — Meety”, który łatwo ukryć/usunąć na iPhonie. W oknie jest też „Wyślij testowe wydarzenie”.
- **Co trafia do kalendarza:** leady z ustawionym „Termin Google”. Domyślnie tylko *moje* (jestem w „Kto dzwonił”, a gdy nikt nie jest wpisany — termin ustawiono z mojego konta, `leads.google_term_by`); można przełączyć na „Całego zespołu”. Zmiana terminu przesuwa wydarzenie, wyczyszczenie terminu albo skasowanie leada/niszy je usuwa. Przeszłych Meetów nie dosyłamy wstecz (już wysłane zostają jako historia). Trafiają tam też przypomnienia (własne i wspólne). Oddzwonienia tylko te, które zapisał Claude (`leads.callback_pinned`, tabela `calendar_callbacks`); klikane w Cold Callu celowo nie, bo zalałyby kalendarz.
- **Jak to działa:** `server/calendarSync.js` uzgadnia stan (co powinno być w kalendarzu vs. co już wysłano — tabele `calendar_events` i `calendar_reminders`) po każdym udanym zapisie leadów/nisz/kont i dodatkowo co 10 minut. Klient CalDAV bez zależności: `server/caldav.js`; wydarzenia `.ics` w strefie `Europe/Warsaw`: `server/ics.js`.
- **Hasło do aplikacji** jest szyfrowane (AES-256-GCM). Klucz: `CALENDAR_SECRET` w `.env` albo — gdy go brak — `data/calendar.key` tworzony automatycznie (leży w `data/`, czyli na wolumenie Dockera, więc przeżywa redeploy). Utrata/zmiana klucza = trzeba połączyć kalendarze ponownie (appka sama to zgłosi).
- **Testy:** `npm test` (atrapa serwera iCloud w `server/calendarSync.test.js`). `CALDAV_SERVER_URL` służy wyłącznie do lokalnych testów z atrapą — na produkcji nie ustawiać.

## Nawigacja

Wspólne zakładki (komputer: pasek u góry, telefon: dół ekranu; Baza i dzwonek są przy profilu) buduje `renderAppNav()` w `public/js/auth-widget.js`. Nowa strona = jeden wpis w `NAV_ITEMS`. Ekran rozmowy (`script.html`) celowo ich nie ma.

**Aplikacje.** Na Starcie, w Kasie, Klientach i Statystykach przełącznik jest filtrem, a w środku aplikacji są tylko jej własne zakładki (`tabs`) (zdarzenie `appchange`, `currentApp()`). Nowa aplikacja = wpis w `APPS` (`server/constants.js`) i w `APP_VIEWS` (`public/js/api.js`). Test pilnuje, żeby obie listy były takie same. Skąd jest klient albo wpis w Kasie, rozstrzyga `server/apps.js`: wybór ręczny, potem lead, na końcu „Inne”.

**Restauracje** (`/restauracje.html`, `server/routes/restaurants.js`, tabela `restaurants`): lokale z systemem z `rsaas/`, ich etap i lista startowa (`RESTAURANT_STEPS` w `constants.js`). Tylko nasza strona sprawy; rezerwacje i goście są w bazie RSaaS.

**Baza.** Nowy klient = wpis w `content/strony.json` i miniatura `public/img/strony/<id>.webp` (640×400). Dokumenty .md apka czyta z repo, lista plików to `DOCS` w `server/routes/baza.js`. Na serwerze kopiuje je `redeploy.sh` (do `webapp/repo/`, poza gitem).

**Szukanie** (`public/js/search.js`, `server/search.js`): pasek na każdej stronie, wstawiany pod `.topbar`; leady, klienci i firmy z mapy, numer porównywany po 9 ostatnich cyfrach. Skrypt musi być przed `auth-widget.js`.

**Przypomnienia** (`server/reminders.js`, tabela `reminders`): dodaje człowiek w Kalendarzu albo Claude. Widać je w Kalendarzu, dzwonku, na Starcie i w iCloud. `user_id` puste = dla obu. Zapis w tle zgłasza zdarzenie `mmates:zmiana`, na które dzwonek i strony dociągają dane.

**Kończące się umowy** (`endingContracts()` w `server/billing.js`): od 60 dni przed końcem do 30 dni po. Start, Klienci, dzwonek i Claude.

**Dzwonek** (`server/routes/notifications.js`): zaległe, dziś, jutro, umowy, rachunki, karty do zrobienia. Liczba = zaległe i dzisiejsze.

**Pieniądze.** `/klienci.html` to ludzie i umowy, wszystkie pieniądze są w `/kasa.html`. Listę „Do rozliczenia” składa `server/settle.js` z dwóch źródeł: rachunków z umów (`billing.js`) i należności dopiętych leadów (`finance.js`), tak żeby jedna wpłata była na liście raz.

## Asystent (Claude w rogu ekranu)

Front: `public/js/assistant.js`, serwer: `server/routes/assistant.js` i `server/assistant/`. Apka uruchamia Claude Code (CLI) na serwerze: model Sonnet, wysiłek medium. Bez klucza API.

- **Konto:** loguje samo Claude Code (`claude auth login` w katalogu osoby). Okienko pokazuje jego link, a wklejony kod podaje mu na wejście (`login.js`). Kodu nie zapisujemy, tokenu apka nie widzi, trzyma go Claude Code w `data/assistant/u<ID>/config`. To samo z terminala: `docker exec -it callcenter npm run -s claude-login`. Każdy loguje się na własne konto, bo jednej subskrypcji nie wolno dzielić.
- **Rozmowa:** jedna wspólna, w tabeli `assistant_messages`. Każda wiadomość to osobne uruchomienie CLI z konta tego, kto pisze. Po ok. 40 wiadomościach starsza część zamienia się w streszczenie (`assistant_chat`), 12 ostatnich zostaje w całości.
- **Co może:** tylko narzędzia z `tools.js`. Czyta wszystkie dane apki, zapisuje pomysły, przypomnienia oraz termin, status, osobę i notatkę przy firmie. Nie rusza pieniędzy, umów ani dopięcia i usuwa wyłącznie przypomnienia. Nie ma dostępu do plików, terminala ani internetu.
- **Charakter i zagadywanie:** `prompt.js` (jaki jest) i `today.js` (`hint()` to dymek raz dziennie, liczony bez Claude; `dayBrief()` to stan dnia w instrukcji).
- **Prywatność:** `redact.js` wycina PESEL, numer dowodu, konta i adres, zanim cokolwiek trafi do Claude.
- **Instalacja:** CLI jest w `Dockerfile` w przypiętej wersji. Lokalnie bierze `claude` z PATH albo `CLAUDE_BIN`.
- **Testy** używają atrapy `server/assistant/fake-claude.cjs`, nic nie wychodzi do sieci.

## Testy

- `npm test`: serwer, na bazie w pamięci.
- `node scripts/webapp-test.mjs` (z głównego folderu repo): kopia apki ze zmyślonymi danymi, wszystkie strony na komputerze i telefonie, klikanie, zrzuty. Prawdziwej bazy nie dotyka.

## Schematy rozmów

Treść z repo leży w `server/scriptsData/`. Poprawki zrobione ołówkiem w apce zapisują się w `data/scripts/` i mają pierwszeństwo, więc przeżywają aktualizację serwera.

W tekście siedzą wstawki, które wypełnia lead: `{firma}`, `{miasto}`, `{z okolic miasta}`, `{na platformie}`, `{Pana|Pani}` i inne (`scriptSource.js`, wartości w `scriptsData/platformTokens.js`). W edytorze widać je jako niebieskie klocki. Odmiana miast: `cityForms.js` (nieznane miasto dostaje formę „z miejscowości X”). Pan czy Pani: `gender.js`, pewne tylko przy właścicielu od scrapera albo imieniu z nazwiskiem w nazwie. Ręczny wybór zapisuje się w kolumnie `gender` leada.

## Wygląd

Czarne tło z delikatnym rysunkiem, ciemne panele, menu na środku nad tytułem, zielone przyciski i Kasa. Logo MMates jest tylko w karcie przeglądarki. Tokeny i zasady warstw są na początku `public/css/style.css`. Tło (`BACKGROUNDS` w `api.js`) każdy wybiera w profilu. Wersja sprzed przebudowy z 22.12.2026 ma w gicie znacznik `webapp-przed-macos`. Zasady produktu i tonu: `PRODUCT.md`.

## Wystawienie na zewnątrz

Bez otwierania portów na routerze: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) — `cloudflared tunnel --url http://localhost:3000`.

## Aktualizacja na serwerze

`cd /DATA/AppData/aiwebsites-repo && sudo bash redeploy.sh`. Pliki repo na serwerze należą do
roota, więc bez `sudo` `git pull` zatrzymuje się w połowie (aplikacja działa dalej, ale kod
zostaje niespójny; naprawa: `sudo git reset --hard origin/main`, baza i `.env` są poza gitem).
