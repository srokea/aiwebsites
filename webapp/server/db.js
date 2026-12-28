const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const dataDir = path.join(__dirname, "..", "data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// DB_FILE tylko dla testow (npm test -> ":memory:"), zeby nigdy nie dotykaly prawdziwej bazy
const db = new Database(process.env.DB_FILE || path.join(dataDir, "coldcall.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Pomocnicza funkcja SQL: zostawia z tekstu same cyfry. Uzywana przy wyszukiwaniu leada po
// numerze telefonu (GET /api/leads/search), zeby spacje/mysliki/plus w bazie i we wpisanym
// numerze nie mialy znaczenia - odpowiednik frontendowego .replace(/\D/g, "").
db.function("digits_only", (value) => String(value ?? "").replace(/\D/g, ""));
// tekst do porownywania: male litery bez ogonkow ("Żaneta" = "zaneta"); lower() w SQLite nie rusza polskich liter
db.function("plain", { deterministic: true }, (value) =>
  String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l")
);

db.exec(`
CREATE TABLE IF NOT EXISTS niches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  niche_id INTEGER NOT NULL REFERENCES niches(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  quality TEXT NOT NULL DEFAULT '',
  has_social TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  tag_instagram INTEGER NOT NULL DEFAULT 0,
  tag_facebook INTEGER NOT NULL DEFAULT 0,
  tag_booksy INTEGER NOT NULL DEFAULT 0,
  tag_youtube INTEGER NOT NULL DEFAULT 0,
  answered TEXT NOT NULL DEFAULT '',
  interested TEXT NOT NULL DEFAULT 'nieruszone',
  caller TEXT NOT NULL DEFAULT '',
  reminder TEXT NOT NULL DEFAULT '',
  callback_when TEXT NOT NULL DEFAULT '',
  google_term TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  called_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_leads_niche ON leads(niche_id);
CREATE INDEX IF NOT EXISTS idx_leads_called_at ON leads(called_at);

CREATE TABLE IF NOT EXISTS lead_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lead_notes_lead ON lead_notes(lead_id);

-- #4 - "Proby": historia prob dzwonienia do leada. Liczba w kolumnie "Proby" to po prostu
-- COUNT(*) wierszy dla danego leada (bez denormalizacji). happened_at to lokalny
-- "YYYY-MM-DDTHH:MM" (jak google_term) - odczyt/zapis bez strefy czasowej.
CREATE TABLE IF NOT EXISTS lead_call_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  happened_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lead_call_attempts_lead ON lead_call_attempts(lead_id);

-- #6 - jedyna historia transakcji (Historia transakcji / Kasa). Wpisy: reczne (source_key
-- NULL), auto-koszty subskrypcji (source_key 'sub:<nazwa>:<YYYY-MM>') i potwierdzone
-- naleznosci klientow (source_key 'due:<id>'). amount_grosze zawsze dodatnie - znak wynika
-- z category ('przychod' | 'wydatek'). occurred_on to lokalna data "YYYY-MM-DD".
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_on TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_grosze INTEGER NOT NULL,
  category TEXT NOT NULL,
  source_key TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(occurred_on);

-- pomysly wpisywane w appce (Baza -> Pomysly); dluzsze opisy zyja w docs/POMYSLY.md
CREATE TABLE IF NOT EXISTS ideas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nowy',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- #6 - naleznosci klientow do POTWIERDZENIA. Generowane z dopietych leadow (jedno 'onetime'
-- wdrozenie + 'monthly' za kazdy pelny miesiac od dopiete_at). status: pending -> confirmed
-- (tworzy wpis w transactions) | skipped (klient nie zaplacil / zrezygnowal).
CREATE TABLE IF NOT EXISTS client_dues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  amount_grosze INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_dues_uniq ON client_dues(lead_id, kind, period);

-- #6 - indywidualna cena klienta (nadpisuje PRICING z constants.js: 300 wdrozenie / 100 mies.).
-- Brak wiersza = cena domyslna. NULL w kolumnie = domyslna dla tego rodzaju oplaty.
CREATE TABLE IF NOT EXISTS client_pricing (
  lead_id INTEGER PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  onetime_grosze INTEGER,
  monthly_grosze INTEGER,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Historia edycji notatki: przy kazdej zmianie tresci stara wersja ladowana jest tutaj
-- (patrz PATCH /api/leads/:id/notes/:noteId), zeby nic nie ginelo po edycji.
CREATE TABLE IF NOT EXISTS lead_note_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES lead_notes(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  replaced_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lead_note_edits_note ON lead_note_edits(note_id);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);

-- Jeden wiersz na uzytkownika (PK = user_id) - kazdy nowy klik po prostu nadpisuje
-- poprzedni, wiec zawsze widac tylko najswiezsza aktywnosc (patrz "kto tu jest" w niche.js).
CREATE TABLE IF NOT EXISTS presence (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL,
  niche_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Zapisane zestawy filtrow (#13): PRYWATNE per osoba i per nisza - "Zestaw 1" Nikodema w
-- Fryzjerach nie ma nic wspolnego z zestawem Sylwestra ani z tym samym zestawem w innej niszy.
-- filters to JSON o tym samym ksztalcie co obiekt filters w niche.js, zeby zapis/odczyt byl
-- jednym przypisaniem, bez tlumaczenia formatow po drodze.
CREATE TABLE IF NOT EXISTS filter_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  niche_id INTEGER NOT NULL REFERENCES niches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  filters TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_filter_sets_owner ON filter_sets(user_id, niche_id);

CREATE TABLE IF NOT EXISTS map_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  osm_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  street TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nieruszone',
  notes TEXT NOT NULL DEFAULT '',
  caller TEXT NOT NULL DEFAULT '',
  last_visited_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_map_pins_status ON map_pins(status);
CREATE INDEX IF NOT EXISTS idx_map_pins_street ON map_pins(street);
CREATE UNIQUE INDEX IF NOT EXISTS idx_map_pins_osm_id ON map_pins(osm_id);

-- Leady z niszy naniesione na mape NFC. Osobna tabela (leads nietkniete). Wspolrzedne wypelnia
-- skrypt server/scripts/geocodeLeads.js. precision: 'exact' = z linku Google Maps ze scrapa,
-- 'city' = tylko srodek miasta. status/notes/caller/last_visited_at = stan OBCHODU pod karty NFC
-- (niezalezny od statusu cold-callowego leada) - dokladnie jak przy pinach OSM w map_pins.
CREATE TABLE IF NOT EXISTS lead_pins (
  lead_id INTEGER PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  precision TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nieruszone',
  notes TEXT NOT NULL DEFAULT '',
  caller TEXT NOT NULL DEFAULT '',
  last_visited_at TEXT,
  geocoded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- karty NFC z opiniami Google (mmates.pl/r/:slug) - kazda zmiana synchronizuje sie tez do
-- Cloudflare KV (patrz routes/reviews.js), skad czyta ja Worker obslugujacy sam link
CREATE TABLE IF NOT EXISTS review_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  business_name TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  google_review_url TEXT NOT NULL DEFAULT '',
  logo_emoji TEXT NOT NULL DEFAULT '',
  scan_count INTEGER NOT NULL DEFAULT 0,
  click_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Modul "Klienci i umowy" (+ rachunki). Dane zleceniobiorcy (PESEL, nr dowodu, nr konta) -
-- zawsze jeden wiersz (id = 1), edytowany w Kasie (Podatki -> Dane na rachunkach).
CREATE TABLE IF NOT EXISTS contractor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  pesel TEXT NOT NULL DEFAULT '',
  id_card TEXT NOT NULL DEFAULT '',
  bank_account TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  issue_city TEXT NOT NULL DEFAULT '',
  student_until TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Klient = dopiety lead (albo ktos spoza cold callingu - lead_id NULL). SET NULL zamiast CASCADE:
-- usuniecie niszy kasuje jej leady, a umowy i rachunki klienta musza to przezyc.
-- name = krotka nazwa na liste ("Colibra iBeauty"), legal_name = firma dokladnie jak na fakturach
-- klienta (idzie na rachunek).
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT '',
  legal_name TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  nip TEXT NOT NULL DEFAULT '',
  regon TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  niche TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_lead ON clients(lead_id) WHERE lead_id IS NOT NULL;

-- Umowy zlecenia. Daty "YYYY-MM-DD" albo '' (ends_on '' = bez daty konca). Kwoty w groszach,
-- NULL = jeszcze nieznana (do uzupelnienia). sites = JSON [{name, domain}] - z tego liczba stron
-- i osobne pozycje na rachunku. bought_out_on ustawia sie samo po oplaceniu rachunku za wykup.
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  number TEXT NOT NULL UNIQUE,
  signed_on TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL DEFAULT '',
  ends_on TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'szkic',
  kind TEXT NOT NULL DEFAULT 'wykonanie_abonament',
  variant TEXT NOT NULL DEFAULT '',
  onetime_grosze INTEGER,
  monthly_grosze INTEGER,
  sites TEXT NOT NULL DEFAULT '[]',
  buyout_grosze INTEGER,
  bought_out_on TEXT NOT NULL DEFAULT '',
  signed_pdf TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id);

-- Rachunki. contract_id BEZ cascade - umowy z rachunkami nie da sie skasowac (dokument ksiegowy).
-- Numer "{seq}/{MM}/{RRRR}", seq kolejny w obrebie roku (UNIQUE year+seq = bez dubli).
-- snapshot = JSON z danymi stron z chwili wystawienia - rachunek renderuje sie TYLKO z niego,
-- wiec pozniejsza zmiana danych klienta/zleceniobiorcy nie zmienia starych rachunkow.
-- period 'YYYY-MM' dla abonamentu, '' dla wykonania/wykupu -> jeden taki rachunek na umowe.
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  number TEXT NOT NULL UNIQUE,
  year INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  issued_on TEXT NOT NULL,
  kind TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  total_grosze INTEGER NOT NULL,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'wystawiony',
  paid_on TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL DEFAULT '{}',
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_seq ON bills(year, seq);

-- "Pomin" przy przypominajce "wystaw rachunek" (np. darmowy miesiac, wykonanie rozliczone inaczej) -
-- ten rachunek nie bedzie juz przypominany. period jak w bills ('' dla wykonania).
CREATE TABLE IF NOT EXISTS bill_skips (
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (contract_id, kind, period)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_once ON bills(contract_id, kind, period);

-- Parowanie kalendarza iCloud (CalDAV) - jeden wiersz na osobe. secret = haslo DO APLIKACJI
-- zaszyfrowane AES-GCM (server/calendarSecret.js), nigdy nie wraca do frontu. calendar_url ''
-- = zalogowano, ale kalendarz jeszcze nie wybrany (drugi krok parowania). scope: 'mine' = tylko
-- Meety, gdzie ta osoba jest "Kto dzwonil" (albo sama ustawila termin), 'all' = wszystkie.
-- alarm_min: -1 = bez przypomnienia. status: 'ok' | 'error' | 'auth_error' (haslo uniewaznione -
-- automatyczny sync stoi, dopoki ktos nie polaczy ponownie albo nie kliknie "Synchronizuj").
CREATE TABLE IF NOT EXISTS calendar_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'icloud',
  server_url TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL,
  secret TEXT NOT NULL,
  home_url TEXT NOT NULL DEFAULT '',
  calendar_url TEXT NOT NULL DEFAULT '',
  calendar_name TEXT NOT NULL DEFAULT '',
  calendar_color TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'mine',
  duration_min INTEGER NOT NULL DEFAULT 30,
  alarm_min INTEGER NOT NULL DEFAULT 15,
  app_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  last_error TEXT NOT NULL DEFAULT '',
  last_sync_at TEXT,
  test_href TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Co juz wyslalismy do czyjego kalendarza. lead_id CELOWO bez FK/CASCADE: po skasowaniu leada
-- (albo calej niszy) wiersz musi przetrwac, zeby sync zdazyl usunac wydarzenie z iCloud.
-- term = google_term w chwili wyslania, content_hash = czy tresc wydarzenia sie zmienila.
CREATE TABLE IF NOT EXISTS calendar_events (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL,
  calendar_url TEXT NOT NULL,
  href TEXT NOT NULL,
  term TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  etag TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lead_id)
);

-- Przypomnienia i wlasne wpisy w kalendarzu (server/reminders.js); user_id NULL = dla obu osob
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  when_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 0,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  done_at TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- to samo co calendar_events, tylko dla przypomnien
CREATE TABLE IF NOT EXISTS calendar_reminders (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_id INTEGER NOT NULL,
  calendar_url TEXT NOT NULL,
  href TEXT NOT NULL,
  term TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  etag TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, reminder_id)
);
-- i dla telefonow zaplanowanych przez Claude (leads.callback_pinned)
CREATE TABLE IF NOT EXISTS calendar_callbacks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL,
  calendar_url TEXT NOT NULL,
  href TEXT NOT NULL,
  term TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  etag TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lead_id)
);

-- Asystent (Claude Code w appce, patrz server/assistant/): jedna wspolna rozmowa. user_id = kto
-- napisal, a przy odpowiedzi: komu Claude odpowiadal. Kont tu nie ma, loguje sie samo Claude Code.
CREATE TABLE IF NOT EXISTS assistant_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- streszczenie starszej czesci rozmowy: obejmuje wiadomosci do upto_id wlacznie
CREATE TABLE IF NOT EXISTS assistant_chat (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  summary TEXT NOT NULL DEFAULT '',
  upto_id INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO assistant_chat (id) VALUES (1);
-- pierwsza wersja czatu (wklejany token, notatki o osobie) - juz nieuzywane
DROP TABLE IF EXISTS assistant_accounts;
DROP TABLE IF EXISTS assistant_notes;
`);

// Proste "migracje" dla kolumn dodanych po pierwszym wydaniu - ALTER TABLE ADD COLUMN
// nie wspiera IF NOT EXISTS we wszystkich wersjach SQLite, wiec ignorujemy blad duplikatu.
function addColumnIfMissing(table, columnDef) {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
  } catch (err) {
    if (!/duplicate column/i.test(err.message)) throw err;
  }
}
addColumnIfMissing("leads", "research_notes TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("leads", "dopiete_at TEXT");
addColumnIfMissing("lead_notes", "updated_at TEXT");
addColumnIfMissing("niches", "color TEXT NOT NULL DEFAULT ''");
// wybor pliku schematu rozmowy per nisza (server/scriptsData/<nazwa>.js); '' = default
addColumnIfMissing("niches", "script_file TEXT NOT NULL DEFAULT ''");
// 'emoji' -> users.avatar to krotki tekst/emoji, 'photo' -> users.avatar to sciezka do wgranego
// pliku (/avatars/<plik>, patrz server/routes/users.js) - dwa rozne sposoby wyswietlenia avatara
addColumnIfMissing("users", "avatar_kind TEXT NOT NULL DEFAULT 'emoji'");
// "czas do decyzji" - zamrozony stoper z panelu bocznego na scheme rozmowy (patrz script.js) -
// ile sekund minelo od otwarcia strony do pierwszej zmiany "Zainteresowany" w danej wizycie
addColumnIfMissing("leads", "decision_seconds INTEGER");
// #11 - godziny otwarcia firmy ("HH:MM" albo pusty string), zeby dalo sie filtrowac
// "kto jest juz otwarty, gdy zaczynam dzwonic"
addColumnIfMissing("leads", "open_time TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("leads", "close_time TEXT NOT NULL DEFAULT ''");
// #14 - etap budowy strony klienta (indeks z SITE_PROGRESS_OPTIONS w constants.js)
addColumnIfMissing("leads", "site_progress INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("leads", "tag_tiktok INTEGER NOT NULL DEFAULT 0");
// znaczek "verified" przy ramce social - ustawiany raz, gdy ktos recznie poprawi tagi
// platform (odroznia recznie zweryfikowane dane od tych prosto ze scrapera/importu CSV)
addColumnIfMissing("leads", "social_verified INTEGER NOT NULL DEFAULT 0");
// sprawdzenie przez scraper leadow: 'claude' = zolty znaczek, 'niepewne' = szare kolko, '' = nic.
// Reczna poprawka (social_verified) zawsze wygrywa
addColumnIfMissing("leads", "social_check TEXT NOT NULL DEFAULT ''");
// kto odbierze: 'k' = Pani, 'm' = Pan, '?' = reczne "nie wiem", '' = zgadujemy z nazwy (server/gender.js)
addColumnIfMissing("leads", "gender TEXT NOT NULL DEFAULT ''");
// kto ostatnio ustawil "Termin Google" (display_name) - wlasciciel Meeta do kalendarza iCloud,
// gdy lead nie ma jeszcze "Kto dzwonil" (patrz calendarSync.js meetingOwner)
addColumnIfMissing("leads", "google_term_by TEXT NOT NULL DEFAULT ''");

// "Najlepsza pora na telefon" (bestTime.js): wynik kazdej proby - 'odebral' | 'oddzwonic' | 'nie',
// pusty = nieznany (stare wpisy sa pomijane w statystyce, nie zgadujemy wstecz)
addColumnIfMissing("lead_call_attempts", "outcome TEXT NOT NULL DEFAULT ''");
// #6 - klucz dedup auto-postow w transactions (subskrypcje / potwierdzone naleznosci).
// Musi byc dodany PRZED indeksem ponizej, bo starsze bazy maja tabele bez tej kolumny.
addColumnIfMissing("transactions", "source_key TEXT");
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_source ON transactions(source_key) WHERE source_key IS NOT NULL"
);
// logo karty NFC jako pelny URL (Cloudflare Worker serwujacy /r/:slug czyta z KV, nie ma
// dostepu do lokalnych wgranych plikow) - zastepuje starsze lokalne logo_path
// nisza moze pokazywac tylko podzbior kolumn tabeli leadow (recznie zakladane nisze) - JSON
// lista kluczy; pusty string = wszystkie kolumny (tak maja wszystkie dotychczasowe nisze)
addColumnIfMissing("niches", "columns TEXT NOT NULL DEFAULT ''");

// lead_pins: stan obchodu (dodane po pierwszej wersji tabeli - stare bazy dostaja kolumny tu)
addColumnIfMissing("lead_pins", "status TEXT NOT NULL DEFAULT 'nieruszone'");
addColumnIfMissing("lead_pins", "notes TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("lead_pins", "caller TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("lead_pins", "last_visited_at TEXT");

// cena klienta przepisana z jego podpisanej umowy (billing.js syncLeadPricing) - wtedy w Kasie
// zamiast edycji jest "z umowy N/RRRR"; NULL = cena ustawiona recznie w Kasie
addColumnIfMissing("client_pricing", "source_contract_id INTEGER");
// rachunek wyslany klientowi (data) - '' = jeszcze nie wyslany (Kasa -> Do rozliczenia)
addColumnIfMissing("bills", "sent_on TEXT NOT NULL DEFAULT ''");
// co oznaczenie "oplacony" utworzylo w Kasie: JSON [{due: id, own: bool} | {tx: id}] - zeby "Cofnij"
// cofnelo dokladnie to (rachunek wykonanie + abonament potwierdza naraz dwie naleznosci)
addColumnIfMissing("bills", "paid_refs TEXT NOT NULL DEFAULT ''");
// podpis zleceniobiorcy na rachunkach: PNG z przezroczystym tlem jako data URL ('' = miejsce na
// podpis odreczny). Kopiowany do migawki rachunku przy wystawieniu.
addColumnIfMissing("contractor", "signature TEXT NOT NULL DEFAULT ''");

addColumnIfMissing("review_links", "logo_url TEXT NOT NULL DEFAULT ''");
// reczna kolejnosc kart w panelu /reviews.html (przeciagnij i upusc) - nie ma nic wspolnego
// z Cloudflare KV, to czysto kosmetyczna kolejnosc widoku admina
addColumnIfMissing("review_links", "sort_order INTEGER NOT NULL DEFAULT 0");
// karta NFC bez logo/emoji (sam tekst) + wlasne tlo strony karty. bg: '' = domyslny gradient
// Workera, '#rrggbb' = jednolity kolor, '#rrggbb,#rrggbb' = gradient z dwoch kolorow
addColumnIfMissing("review_links", "show_logo INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("review_links", "bg TEXT NOT NULL DEFAULT ''");
// zdjecie w tle karty (pelny URL, jak logo_url) + rozmycie tego zdjecia w px (0 = ostre)
addColumnIfMissing("review_links", "bg_image_url TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("review_links", "bg_blur INTEGER NOT NULL DEFAULT 0");
// kadr zdjecia w tle osobno dla telefonu (m) i komputera (d): JSON {"m":{x,y,z},"d":{x,y,z}},
// x/y = punkt zdjecia w % (50/50 = srodek), z = zblizenie w % (100 = bez zblizenia). '' = srodek
addColumnIfMissing("review_links", "bg_crop TEXT NOT NULL DEFAULT ''");
// punkt z mapy, z ktorego powstala karta ("osm:12" / "lead:34"), '' = dodana recznie
addColumnIfMissing("review_links", "pin_ref TEXT NOT NULL DEFAULT ''");
// dzien ostatniego skanu (RRRR-MM-DD) z licznika w Cloudflare KV - do przypomnienia "karty bez ruchu"
addColumnIfMissing("review_links", "last_scan_on TEXT NOT NULL DEFAULT ''");
// skad klient / wpis w Kasie: wartosc z APPS (constants.js), '' = wylicz samo (patrz apps.js)
addColumnIfMissing("clients", "source TEXT NOT NULL DEFAULT ''");
// 1 = "Oddzwon" zapisane przez Claude na czyjas prosbe: idzie do iCloud i obowiazuje takze przy dopietym kliencie
addColumnIfMissing("leads", "callback_pinned INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("transactions", "app TEXT NOT NULL DEFAULT ''");
// Jednorazowy backfill: istniejace karty (sprzed dodania tej kolumny) dostaja kolejnosc
// zgodna z dotychczasowym sortowaniem (najnowsze pierwsze), zeby nic nie "skoczylo" po starcie.
// Warunek na sort_order=0 dla wszystkich = po pierwszym uruchomieniu juz nie zlapie (nowe karty
// dostaja realny numer przy tworzeniu, wiec nie beda mialy 0, chyba ze to jedyna karta).
if (
  db.prepare("SELECT COUNT(*) c FROM review_links WHERE sort_order != 0").get().c === 0 &&
  db.prepare("SELECT COUNT(*) c FROM review_links").get().c > 1
) {
  const rows = db.prepare("SELECT id FROM review_links ORDER BY created_at DESC").all();
  const setOrder = db.prepare("UPDATE review_links SET sort_order = ? WHERE id = ?");
  db.transaction(() => rows.forEach((r, i) => setOrder.run(i, r.id)))();
}

// Jednorazowy seed: stan jak dawna sztywna mapa NICHE_SCRIPTS (kosmetyczki mialy swoj plik,
// reszta default). Idempotentne - po ustawieniu wartosci warunek '' juz nie zlapie.
db.prepare("UPDATE niches SET script_file = 'kosmetyczki' WHERE slug = 'kosmetyczki' AND script_file = ''").run();

// Jednorazowe sprzatanie: kolumna call_script byla dodana przez pomylke (schematy rozmow
// zyja w server/scriptsData/, nie w bazie) - usuwamy ja razem z wpisanymi testowo danymi.
// Brak kolumny = nic do zrobienia, wiec kolejne starty to no-op.
try {
  db.exec("ALTER TABLE niches DROP COLUMN call_script");
} catch (err) {
  if (!/no such column/i.test(err.message)) throw err;
}

// Jednorazowa migracja danych: "nie" bywalo domyslna wartoscia dla leadow, ktorych nikt
// jeszcze nie ruszyl (stary default w schemacie) - a to co innego niz swiadome odrzucenie.
// Kazdy taki lead (bez Kto dzwonil i bez Odebral) przestawiamy na "nieruszone". Idempotentne:
// po pierwszym uruchomieniu nie ma juz nic do zmiany, wiec kolejne starty to no-op.
db.prepare(
  `UPDATE leads SET interested = 'nieruszone' WHERE interested = 'nie' AND caller = '' AND answered = ''`
).run();

// Naprawa po starych importach: w notatkach z researchu jest link do profilu (IG/FB/Booksy...), a tag
// zostal pusty. Dokladamy tylko brakujace i tylko tam, gdzie nikt nie poprawial tagow recznie.
{
  const { PROFILE_URL_PATTERNS } = require("./csvImport");
  const rows = db.prepare("SELECT * FROM leads WHERE research_notes LIKE '%.%/%' AND social_verified = 0").all();
  db.transaction(() => {
    for (const lead of rows) {
      for (const [tag, re] of Object.entries(PROFILE_URL_PATTERNS)) {
        if (!lead[`tag_${tag}`] && re.test(lead.research_notes)) db.prepare(`UPDATE leads SET tag_${tag} = 1 WHERE id = ?`).run(lead.id);
      }
    }
  })();
}

// Jednorazowa migracja danych: "Strona" i "Tymczasowo zamkniete" licza sie teraz jako zrobione
// samodzielnie (patrz autoCall w constants.js / leadStatus.js), nawet bez Kto dzwonil / Odebral -
// backfillujemy called_at dla istniejacych leadow, ktore mialy taki status ustawiony wczesniej,
// zeby postep/statystyki zgadzaly sie od razu bez recznego dotykania kazdego leada.
db.prepare(
  `UPDATE leads SET called_at = COALESCE(called_at, updated_at, datetime('now'))
   WHERE interested IN ('strona', 'zamkniete') AND called_at IS NULL`
).run();

// Jednorazowa migracja danych: dopiete_at (od kiedy liczymy dochod z abonamentu klienta,
// patrz panel Kasy / /api/stats) nie istnial przed wprowadzeniem tej kolumny - dla juz
// dopietych klientow backfillujemy najlepszym dostepnym przyblizeniem daty domkniecia.
db.prepare(
  `UPDATE leads SET dopiete_at = COALESCE(called_at, updated_at, created_at)
   WHERE interested = 'dopiete' AND dopiete_at IS NULL`
).run();

// Jednorazowa migracja danych: notatki przenosza sie z pojedynczego pola tekstowego
// leads.notes do osobnej tabeli lead_notes (kazda notatka z data utworzenia - patrz widok
// "tablicy korkowej"). Stara tresc staje sie pierwszym wpisem z data ostatniej edycji leada,
// a pole zrodlowe jest czyszczone - dzieki temu drugi start nie ma juz nic do przeniesienia.
db.transaction(() => {
  db.prepare(
    `INSERT INTO lead_notes (lead_id, content, created_at)
     SELECT id, notes, COALESCE(updated_at, datetime('now')) FROM leads WHERE notes <> ''`
  ).run();
  db.prepare(`UPDATE leads SET notes = '' WHERE notes <> ''`).run();
})();

// Naprawa buga: "leads", "lead_notes", "lead_note_edits" i "api_keys" istnialy juz w bazie
// zanim ich CREATE TABLE powyzej dostal klauzule "ON DELETE CASCADE" - a CREATE TABLE IF
// NOT EXISTS nie modyfikuje istniejacej tabeli, wiec ograniczenie nigdy realnie nie
// zadzialalo. Efekt: usuniecie niszy kasowalo sama nisze, ale jej leady zostawaly w bazie
// jako osierocone (niche_id wskazujacy donikad) i na zawsze zawyzaly globalne liczniki
// (total/eligible) na dashboardzie, zanizajac % wykonanych polaczen. SQLite nie pozwala
// dodac ograniczenia FK przez ALTER TABLE, wiec jedyne wyjscie to przebudowa tabeli wg
// oficjalnej procedury (foreign_keys=OFF, kopia do nowej tabeli z poprawnym constraintem,
// podmiana, foreign_key_check, foreign_keys=ON). Idempotentne - kolejne starty to no-op.
function ensureCascadeDelete(table, fkColumn, refTable) {
  const already = db
    .pragma(`foreign_key_list(${table})`)
    .some((fk) => fk.table === refTable && fk.from === fkColumn && String(fk.on_delete).toUpperCase() === "CASCADE");
  if (already) return;

  // Sprzatamy wiersze juz osierocone przez ten sam bug - inaczej rebuild wywroci sie na
  // foreign_key_check (te wiersze i tak byly niewidoczne/nieuzywalne z poziomu UI).
  db.prepare(`DELETE FROM ${table} WHERE ${fkColumn} NOT IN (SELECT id FROM ${refTable})`).run();

  const cols = db.pragma(`table_info(${table})`);
  const colDefs = cols.map((c) => {
    if (c.pk) return `${c.name} ${c.type} PRIMARY KEY AUTOINCREMENT`;
    let def = `${c.name} ${c.type}`;
    if (c.notnull) def += " NOT NULL";
    if (c.dflt_value !== null) def += ` DEFAULT (${c.dflt_value})`;
    if (c.name === fkColumn) def += ` REFERENCES ${refTable}(id) ON DELETE CASCADE`;
    return def;
  });
  const colNames = cols.map((c) => c.name).join(", ");
  const tmpTable = `${table}__rebuild`;
  const indexSqls = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL")
    .pluck()
    .all(table);

  db.pragma("foreign_keys = OFF");
  db.transaction(() => {
    db.exec(`CREATE TABLE ${tmpTable} (${colDefs.join(", ")})`);
    db.exec(`INSERT INTO ${tmpTable} (${colNames}) SELECT ${colNames} FROM ${table}`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${tmpTable} RENAME TO ${table}`);
    for (const sql of indexSqls) db.exec(sql);
  })();
  db.pragma("foreign_keys = ON");

  const problems = db.pragma("foreign_key_check");
  if (problems.length) throw new Error(`foreign_key_check nie przeszedl po przebudowie ${table}: ${JSON.stringify(problems)}`);
}
ensureCascadeDelete("leads", "niche_id", "niches");
ensureCascadeDelete("lead_notes", "lead_id", "leads");
ensureCascadeDelete("lead_note_edits", "note_id", "lead_notes");
ensureCascadeDelete("api_keys", "user_id", "users");

// Aplikacja "Restauracje" (routes/restaurants.js). Przy zakladaniu tabeli wpada Alticcio: wersja
// pokazowa systemu, lokal nie jest podpisany.
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'restaurants'").get()) {
  db.transaction(() => {
    db.exec(`CREATE TABLE restaurants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'rozmowa',
      site_url TEXT NOT NULL DEFAULT '',
      panel_url TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      steps TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    db.prepare("INSERT INTO restaurants (name, city, status, site_url, panel_url, note, steps) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "Alticcio", "Gdańsk", "pokaz", "https://alticcio.pages.dev/", "https://alticcio.pages.dev/panel/",
      "Na niej pokazujemy system kolejnym lokalom..", '["strona"]'
    );
  })();
}

module.exports = db;
