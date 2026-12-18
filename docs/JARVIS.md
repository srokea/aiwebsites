# Jarvis — tablica

Osobisty asystent: dzwoni i pisze przez WhatsAppa, łączy Maca, iPhone'a, okulary i nasze systemy.
Jeszcze nie zbudowany. Tu zbieramy jego moduły („odnogi”), żeby przy budowie mieć wszystko w jednym miejscu.

| Moduł | Co robi | Stan | Szczegóły |
|---|---|---|---|
| **Rdzeń: telefon przez WhatsAppa** | Jarvis dzwoni albo pisze, Ty odpowiadasz głosem/tekstem | do zbudowania (warunek reszty) | niżej, „Rdzeń” |
| **Strażnik limitu Claude** | Przed resetem limitu pyta, czy jeszcze go używasz; jeśli nie — Claude robi kolejkę zadań | pomysł 9.12.2026 | niżej |
| Mirroir (Mac ↔ iPhone) | Claude klika w aplikacje na iPhonie przez MacBooka | niezainstalowane | `docs/POMYSLY.md` „Mirroir MCP” |
| Oczy (okulary Meta) | Klik na oprawce → zdjęcie → odpowiedź Claude'a | czeka na okulary | `docs/POMYSLY.md` „Okulary Meta + Claude”, `docs/META-GLASSES.md` |
| CallJarvis | Nagranie cold calla → brief → Przypomnienia/Kontakty | pomysł | wzmianka w `docs/POMYSLY.md` (Mirroir) |
| Cold calle (webapp) | Odczyt leadów i follow-upów z webappu | API gotowe, read-only | `webapp/JARVIS_API.md` |
| **Trener cold calli** | Analiza każdego nagrania (hooki, tempo, ton) + wirtualny klient do treningu | pomysł 15.12.2026, wykonalne | niżej |
| **Głos Jarvisa** | Polski głos w stylu filmowego Jarvisa | pomysł 15.12.2026, technicznie tak, prawnie ryzyko | niżej |
| **Nauka z ekranu** | Nagrywasz dzień pracy → Claude w nocy opisuje zadania i błędy → krótki raport z klipami → douczanie modelu do klikania | plan 15.12.2026, budujemy niedługo | niżej |
| Alarm o awarii strony | Uptime Kuma → WhatsApp: która strona padła i dlaczego | pomysł, Kuma stawia Sylwek | `docs/POMYSLY.md` „Alarm o awarii strony” |
| Powiadomienie „limit wrócił” | Po resecie okna Claude'a wiadomość na WhatsAppie: limit jest, można pracować | luźny pomysł 15.12.2026, mały | niżej, „Luźne pomysły” |
| Clicky (AI buddy) | Asystent przy kursorze na ekranie | luźny pomysł 15.12.2026 | niżej |
| Wirtualna szafa | Jarvis zna Twoje ubrania i Twój gust, doradza zestawy; pokaz w projektorze 3D | luźny pomysł 15.12.2026 | niżej |
| **Smart-prompt z głosu** | Mówisz luźno → Jarvis robi z tego zwięzły, wierny prompt dla Claude Code | pomysł 15.12.2026, większy | niżej |
| OpenUltron (wzór/test na PC) | Gotowy asystent głosowy na Windows: wake word offline, Voice ID, Gmail/kalendarz, Pilot klika za Ciebie | do przetestowania na PC 17.12.2026 | niżej, „OpenUltron” |

## Rdzeń

- Kanał: WhatsApp (połączenie głosowe albo wiadomość z przyciskami „tak / nie”). Do sprawdzenia przy budowie:
  WhatsApp Business Cloud API (połączenia inicjowane przez firmę wymagają numeru firmowego i zgody odbiorcy),
  zapasowo zwykłe połączenie przez Twilio albo sama wiadomość.
- Mózg: Claude (API albo `claude -p` na Macu), pamięć i zasady z tego repo.

## Strażnik limitu Claude (pomysł 9.12.2026)

**Problem:** limit subskrypcji (okno 5-godzinne i tygodniowy) przepada, jeśli nie zużyjemy go przed resetem.
9.12.2026 było tak: 70% okna wolne, reset o 20:30, tygodniowy „do spalenia” — Claude przerobił wtedy listę
zadań, które mógł zrobić sam.

**Jak ma działać:**
1. Jarvis sprawdza stan limitu (np. środa–czwartek przed resetem tygodniowym albo gdy okno 5-godzinne
   kończy się z dużym zapasem) i czy w `docs/KOLEJKA.md` są zadania.
2. Jeśli zapas jest duży i kolejka niepusta — dzwoni / pisze na WhatsAppie:
   „Zostało X% limitu do resetu o HH:MM (tygodniowy: Y% do czwartku). Planujesz jeszcze dziś
   (albo dziś i jutro) korzystać z Claude'a?”
3. Odpowiedź:
   - **nie** → Jarvis odpala Claude'a na Macu z kolejką (`claude -p` z poleceniem „rób `docs/KOLEJKA.md`
     od góry, w budżecie Z%”). Claude pracuje według zasad z `CLAUDE.md` (agenci, commit i push skończonych
     zmian; bez publikacji stron, DNS i wiadomości do klientów — to zostaje w kolejce „czeka na zgodę”).
   - **tylko dziś** → Jarvis zapyta jutro jeszcze raz.
   - **tak** → nic nie robi.
4. Na koniec Claude wysyła krótkie podsumowanie (WhatsApp / powiadomienie): co zrobione, co czeka na decyzję.

**Budżet:** Claude sam szacuje, co się zmieści. Punkt odniesienia z 9.12.2026: rozmowa z ok. 270 tys. tokenów
odpowiedzi + 36 mln tokenów odczytu z cache na Opusie + 7 agentów ≈ 28% okna 5-godzinnego. Zostawia ~10% zapasu.
Kod robią agenci na Sonnecie (taniej dla limitu), główna sesja tylko składa wyniki.

**Do sprawdzenia przy budowie:**
- Skąd Jarvis zna stan limitu: lokalne logi Claude Code (np. narzędzie typu `ccusage`), dane limitu
  przekazywane do statusline Claude Code albo ręcznie podane godziny resetu. Bez pewnego źródła — tylko
  harmonogram („środa 18:00 i czwartek 12:00”).
- Uruchamianie bez okna terminala: `claude -p` z ustawieniami uprawnień z repo, logi do pliku, limit czasu.
- Bezpieczeństwo: tryb nienadzorowany tylko dla zadań z sekcji „Może zrobić sam” w kolejce.

## Trener cold calli (pomysł 15.12.2026)

**Pomysł:** każdy cold call jest już nagrywany. Jarvis (1) analizuje każdą rozmowę i daje poprawki: które hooki
działają, które nie, (2) śledzi, jak mówisz (wyraźność, tempo, ton, emocje), (3) z bazy nagrań składa
**wirtualnego klienta** — gdy dawno nie dzwoniłeś, rozgrzewasz się na AI zamiast palić prawdziwe leady.

**Ocena wykonalności:**

| Część | Wykonalność | Jak |
|---|---|---|
| Transkrypcja + kto mówi | ✅ łatwe, od zaraz | Whisper (lokalnie) albo ElevenLabs Scribe — z podziałem na mówców i znacznikami czasu |
| Analiza hooków i przebiegu | ✅ łatwe | Claude czyta transkrypt + wynik z webappu (umówione / odmowa / oddzwonić) → co padło w pierwszych 15 s, przy jakim zdaniu klient się zamknął, jakie obiekcje wracają |
| Statystyka „co działa” | 🟡 wymaga danych | Sensowne wnioski od ~50–100 rozmów; poniżej to anegdoty, nie wzorce |
| Tempo, pauzy, „yyy”, przerywanie | ✅ łatwe | Liczone ze znaczników czasu transkrypcji (słowa/min, długość pauz, kto ile mówi) |
| Wyraźność | 🟡 przybliżenie | Pewność rozpoznania mowy per słowo jako miara; nie idealne, ale pokazuje trend |
| Ton, emocje | 🟡 osobne narzędzie (lokalnie: emotion2vec + Parselmouth/openSMILE, opcjonalnie Qwen2.5-Omni; Hume i GPT-4o tylko w chmurze) | Claude czyta tekst, nie słyszy głosu. Potrzebny model od emocji w audio (np. Hume AI) albo model audio typu GPT-4o / Gemini, który dostaje sam plik. Działa, ale ocena jest „orientacyjna”, nie wyrocznia |
| Wirtualny klient | ✅ wykonalne | ElevenLabs Conversational AI / OpenAI Realtime: głos + persona zbudowana z bazy (typy klientów, ich obiekcje, sposób odmawiania, poziom trudności). Dzwonisz, AI gra np. „zajętego barbera, który nie ma czasu”, potem dostajesz ocenę jak po prawdziwej rozmowie |

**Kolejność budowy:** transkrypcja → raport po każdej rozmowie → raport tygodniowy (hooki) → metryki głosu →
wirtualny klient (najlepszy, gdy baza ma już kilkadziesiąt rozmów).

**Uwaga prawna (RODO):** nagrywanie rozmów z firmami wymaga poinformowania rozmówcy (np. „rozmowa jest nagrywana”)
i podstawy prawnej. Do bazy treningowej brać transkrypty bez danych osobowych (imiona, numery → zanonimizowane),
nagrania kasować po okresie, który ustalimy. Do sprawdzenia, jak to wygląda dziś w webappie.

## Głos Jarvisa (pomysł 15.12.2026)

**Pomysł:** głos Paula Bettany'ego (filmowy Jarvis) — nie ma go w ElevenLabs. Wyciąć z filmów Marvela fragmenty,
gdzie mówi tylko on, i zrobić z nich klon głosu mówiący po polsku.

**Technicznie: tak, da się.**
- Wycinanie: AI to ogarnia — oddzielenie głosu od muzyki i efektów (Demucs / UVR), rozpoznanie, kto mówi
  (pyannote), wybór czystych fragmentów. Wystarczy 10–30 min czystego głosu, więcej nie trzeba.
- Polski z angielskich nagrań: współczesne modele klonują głos między językami (XTTS, F5-TTS, Fish Speech —
  lokalnie, darmowo). Barwa zostanie, akcent będzie lekko „angielski”, co tu nawet pasuje.
  Alternatywa: dowolny polski TTS + konwersja barwy (RVC) na jego głos.

**Prawnie i regulaminowo: ryzyko.**
- ElevenLabs i podobne usługi **zabraniają** klonowania cudzego głosu bez zgody (profesjonalny klon wymaga
  weryfikacji głosem właściciela) — tam to nie przejdzie i grozi blokadą konta.
- Głos to dobro osobiste (art. 23 KC), a audio z filmów jest chronione prawem autorskim. Do **czysto prywatnego**
  użytku na własnym Macu ryzyko jest niskie, ale: nigdy w rozmowach z klientami, w reklamach, rolkach
  ani niczym publicznym, i nie wrzucamy modelu ani nagrań do repo (repo jest publiczne).

**Decyzja 15.12.2026:** klon tylko prywatnie, lokalnie na Macu, wyłącznie do mówienia do Ciebie w pokoju.
Plan: Demucs/UVR → pyannote → 10–30 min czystych fragmentów → XTTS-v2 (ma polski) albo polski TTS + RVC.
Nagrania i model trzymamy poza repo (folder poza `Websites/`).

**Wcześniejsza rekomendacja (zapas):** zacząć od głosu zaprojektowanego w ElevenLabs Voice Design („spokojny brytyjski kamerdyner,
ciepły, lekko ironiczny”, po polsku) — legalny, od razu działa przez API i w rozmowach WhatsApp. Klon Bettany'ego
ewentualnie jako prywatny eksperyment lokalny, nie jako głos produkcyjny.

**Plan wykonania (15.12.2026):**
- Źródła (legalnie, płyty Blu-ray): **WandaVision cały sezon** (barwa — Vision, czysty głos) + **Iron Man 1**
  (sposób mówienia Jarvisa; 10–20 s czystego Jarvisa jako klip referencyjny przy generowaniu). Disney+ nie daje plików.
- Jarvis vs Vision: ta sama barwa, inny sposób mówienia i obróbka. Model uczony głównie na Visionie, styl z referencji
  Jarvisa, na końcu lekki pogłos/EQ jak w filmach.
- Skrypty: `~/JarvisVoice/` (poza repo) → kopiujemy na PC (Win11, RTX 3060 12 GB, 32 GB RAM). Demucs → pyannote →
  dopasowanie do referencji (ECAPA) → filtr jakości → faster-whisper → `dataset/` (wavs + metadata.csv pod XTTS-v2).
- Pierwszy test: odcinek 3 (kolor, bez śmiechów publiczności), potem dobór `--threshold` z `report_borderline.csv`.
- Następny krok po bazie: fine-tune XTTS-v2 (jeszcze nie napisany).

## Nauka z ekranu (plan 15.12.2026)

**Cel:** Jarvis ma umieć korzystać z komputera jak człowiek tam, gdzie nie ma API (np. Messenger —
główny komunikator, bez API do prywatnego konta). Uczy się z nagrań Twojej pracy, nie na żywo.

**Przebieg dnia:**
1. **Dzień (PC, lokalnie, 0 tokenów):** nagrywanie ekranu + log kliknięć i klawiszy (gdzie, kiedy).
   Pomijane: bank, menedżer haseł, okna z hasłami (lista aplikacji do wykluczenia).
2. **Noc, lokalnie:** skrypt wycina martwe fragmenty (nieruchomy ekran, film, czytanie) i tnie resztę
   na zadania. Z ~6 h zostaje ~1–2 h akcji.
3. **Noc, Haiku (`claude -p`):** klatki z każdego zadania → jedno zdanie opisu + flaga
   ✅ / ⚠️ (cofnięcia, kliknięcia obok, powtórki, zamknięte okna).
4. **Noc, Opus:** tylko ⚠️ → rozstrzyga błąd / normalne działanie; podsumowanie dnia.
5. **Rano, Ty (~10–15 min):** raport dnia (lista zadań z godzinami i ✅/⚠️/❌) + klipy 10–20 s
   tylko dla ⚠️/❌ z zaznaczonym kliknięciem. „Zgoda” albo „źle, było tak…”. ✅ nie trzeba oglądać.
6. **Raz w tygodniu, PC w nocy:** douczanie (LoRA, Unsloth) modelu do klikania (UI‑TARS / ShowUI /
   OS‑Atlas, wersja mieszcząca się w RTX 3060 12 GB) na ✅ i poprawionych przykładach.

**Budżet:** do **20% okna 5 h dziennie** (zgoda 15.12.2026). Szacunek (niska pewność, brak pomiarów
na obrazach): wszystko z dnia ~20%, zmniejszone zrzuty ~6%, same wybrane zadania ~2%.
Najlepiej z limitu, który i tak przepada przed resetem (patrz Strażnik limitu).
Po pierwszej nocy: podać % przed i po → punkt do kalibracji limitu.

**Prywatność:** nagrania, logi i zbiory do douczania tylko na PC, poza repo (repo jest publiczne).
Zrzuty wysłane do Claude'a wychodzą do Anthropic — wykluczenia aplikacji działają **przed** wysyłką.
Wiadomości innych osób na Messengerze trafiają do analizy: na start tylko Twoje własne akcje,
bez archiwizowania treści rozmów poza tym, co potrzebne do zadania.

**Plan budowy:**
1. Rejestrator na PC: wideo (ffmpeg) + log kliknięć/klawiszy (np. `pynput`) ze znacznikami czasu,
   lista wykluczonych aplikacji. Sprawdzić gotowe (OpenAdapt), zanim piszemy własny.
2. Cięcie: wykrywanie zmian ekranu + grupowanie kliknięć w zadania (jak `scripts/reels.py` dla klatek).
3. Nocna analiza: `claude -p` (Haiku → Opus dla ⚠️), wynik w JSON + raport HTML z klipami.
4. Pilotaż 1 dzień → pomiar limitu → decyzja, czy zostajemy przy „wszystko”, czy tylko wybrane zadania.
5. Wybór i uruchomienie modelu do klikania na PC; pierwsze douczanie po ~tygodniu danych.
6. Podpięcie do Jarvisa: mózg (Claude) mówi **co**, model do klikania **gdzie**.

**Pierwsze zadanie do nauki:** czytanie i odpisywanie na Messengerze.

## Luźne pomysły (15.12.2026)

- **Powiadomienie „limit wrócił”:** odnoga Strażnika limitu. Jarvis zna godzinę resetu okna 5 h
  (z `~/.claude/usage-last.json` / ccusage albo podanej ręcznie) i o tej porze pisze na WhatsAppie.
  Mały: jeden zaplanowany komunikat. Na start może być `PushNotification`/ntfy, WhatsApp po zbudowaniu Rdzenia.
- **Clicky (AI buddy):** asystent „obok kursora”, który widzi ekran i podpowiada. Do sprawdzenia,
  co to dokładnie za projekt (nazwa z rozmowy) i czy to nie dubluje „Nauki z ekranu”.
- **Wirtualna szafa:** zdjęcia Twoich ubrań → katalog (rodzaj, kolor, styl) → Jarvis uczy się Twojego
  gustu z ocen („podoba się / nie”) i proponuje zestawy na dzień/okazję. Pokaz w projektorze
  hologramów 3D (~800 zł) — to dodatek, sama szafa działa na telefonie. Gust = najpierw opis
  preferencji + historia ocen w pamięci, douczanie modelu niepotrzebne.

## Smart-prompt z głosu (pomysł 15.12.2026)

**Co:** mówisz luźny „dump z głowy” do projektu, nagranie idzie na żywo do Jarvisa, a on robi z tego
zwięzły prompt dla Claude Code: bez „yyy”, powtórzeń i zawracania, z zachowanym **całym** sensem
(decyzje, wyjątki, „ale nie to”). Przed wysłaniem pokazuje wersję do akceptacji.

**Wykonalność: tak, w całości lokalnie na PC (RTX 3060 12 GB, 32 GB RAM):**
- mowa → tekst: faster-whisper large-v3-turbo (już mamy w planie głosu), prawie na żywo,
- tekst → prompt: lokalny model 7–8B albo Qwen4‑35B‑A3B — czyszczenie i streszczanie to ich mocna strona,
- 0 limitu Claude'a na samo czyszczenie. Na Macu też pójdzie (Whisper + mniejszy model).

**Realna oszczędność — uczciwie:** mała. Twoja wypowiedź to zwykle 500–2000 tokenów, a każde
wywołanie Claude Code czyta ok. 150 tys. kontekstu. Skrócenie wypowiedzi o połowę oszczędza ułamek
procenta. Prawdziwy zysk: Claude szybciej i trafniej łapie, o co chodzi (mniej dopytywania
i poprawek = mniej tur = to dopiero oszczędza limit).

**Ryzyko:** lokalny model może „wygładzić” ważny niuans. Dlatego: podgląd przed wysłaniem,
a surowa transkrypcja zapisana obok (Claude może do niej zajrzeć przy wątpliwości).

**Plan:** 1) skrót klawiszowy start/stop nagrywania, 2) Whisper lokalnie, 3) lokalny model z instrukcją
„zachowaj każdą decyzję, wyjątek i liczbę; usuń wypełniacze i powtórki; wypunktuj”, 4) okno podglądu
→ wklejenie do Claude Code. Test: 10 prawdziwych dumpów, porównanie z surową wersją.

## OpenUltron — gotowiec na Windows do podpatrzenia (17.12.2026)

Źródło: rolka https://www.instagram.com/p/Dg9nmC6SMEV/, repo `codeWithNitish01/OpenUltron`
(Apache‑2.0, ~1k gwiazdek, założone 28.11.2026, aktywne). Werdykt: ŚRODEK/bliżej HIT.

- **Działa:** wake word „Ultron” offline, Voice ID (ignoruje TV i innych), przypomnienia, Google
  Calendar, Gmail (tylko szkice), opis ekranu lokalnym modelem, Pilot — klika w Windowsie po nazwach
  przycisków (jak czytnik ekranu), Esc×2 przerywa, pyta przed usuwaniem/wysyłką/zakupem.
- **Przesadzone w rolce:** „offline” tylko częściowo — mózg to darmowe API NVIDIA/OpenRouter (chmura,
  limity), bez sieci zostaje mały Qwen 2B; Pilot wymaga sieci. Jedyne nagrane demo Pilota to kalkulator.
- **U nas:** tylko Windows → PC (RTX 3060), nie Mac. Lokalny model można podmienić na większy
  (patrz `docs/POMYSLY.md` „Lokalny model Qwen4”).
- **Co wziąć do Jarvisa:** Voice ID, wake word offline, Pilot po nazwach przycisków zamiast zrzutów
  (pasuje do „Nauki z ekranu”).
- **Test:** zainstalować na PC przez Claude Code wg README, sprawdzić polski (rozpoznawanie i odpowiedzi),
  Pilota na 2–3 prawdziwych zadaniach.

## Cel: Jarvis używa komputera jak człowiek (17.12.2026)

Użytkownik chce, żeby Jarvis klikał i pisał w przeglądarce i aplikacjach jak człowiek, kilka zadań
naraz — wzór: rolka https://www.instagram.com/p/Dg_GuhvzJwB/ (Joey Seeman; jednym poleceniem głosowym:
gra w 2048, szukanie restauracji, otwarcie menu, obliczenie). Narzędzie w rolce nienazwane.
Kandydaci do sprawdzenia: Claude computer use / Claude w Chrome, Pilot z OpenUltron (wyżej),
moduł „Nauka z ekranu”.


### Lokalne „ręce” i „mózg” do klikania (plan 17.12.2026)

Nie rozbieramy Claude in Chrome (regulamin, a i tak to tylko ręce — mózg to Claude w chmurze).
Gotowe ręce, open source:
- **chrome-devtools MCP** (już w `.mcp.json`) / **Playwright MCP** — prawdziwy Chrome, czyta stronę jako tekst.
- **browser-use** (Python, działa z Ollamą), **Nanobrowser** (wtyczka Chrome z lokalnym modelem).
- **Pilot z OpenUltron** — cały Windows, nie tylko przeglądarka.

Wąskie gardło to mózg: 7–8B gubi się po kilku krokach; na PC (RTX 3060) Qwen4‑35B‑A3B na proste zadania
powinien wystarczyć (wolniej i bardziej omylnie niż Claude). Model ma dostawać listę przycisków/pól
jako tekst (drzewo dostępności), nie zrzuty ekranu.

Układ: domyślnie lokalny model + Playwright MCP/browser-use (za darmo, prywatnie) → trudne zadanie
albo utknięcie → przełączenie na Claude'a.

**Test (jedno popołudnie na PC):** Ollama + Qwen4 + browser-use, trzy zadania z rolki: 2048 do 64,
restauracja z godzinami i menu, obliczenie. Zapisać: czy zrobił, ile trwało, gdzie utknął.

## Jarvis dzwoni, gdy utknie (rolka 18.12.2026)

Źródło: https://www.instagram.com/p/DhFScQEydQH/ (Bland AI + Claude Code). Werdykt: ŚRODEK/KIT —
ekrany to makiety, numer z USA. Bland mamy już w POMYSLY (AI recepcjonistka).

- Pomysł do wzięcia: przy długim zadaniu agent nie zgaduje, tylko pyta — najpierw push/Telegram
  (tanio, już mamy PushNotification), telefon głosowy dopiero gdy pilne.
- Research 18.12: Bland ma oficjalny MCP do Claude Code (`claude mcp add --transport http bland https://api.bland.ai/v1/mcp`),
  0,14 $/min (plan Start); brak danych o polskim i numerach +48 — sprawdzić jednym testowym połączeniem.

## OpenSky — agent „ręce” na PC do testu (rolka 18.12.2026)

Źródło: https://www.instagram.com/p/DhFOMvFMcya/, repo github.com/saadkamal/opensky (MIT, ~5,5k ★,
v0.9.2, wczesna wersja, ~97 otwartych issues). Werdykt: warto testować.

- Steruje komputerem głosem/tekstem (otwiera aplikacje, klika, pisze). Mac/Windows/Linux, Node 24.
- „Offline” tylko z Ollamą (Qwen3-VL 4B/8B, Gemma 3 4B) — powinno wejść w RTX 3060 12 GB (nie sprawdzone).
  Bez tego trudne zadania idą do chmury razem ze zrzutem ekranu.
- Test: PC, tryb lokalny, „zatwierdzaj każdą akcję”. Porównać z OpenUltron (Windows-only Pilot,
  domyślnie chmurowe klucze) i z planem „Lokalne ręce i mózg” wyżej.

## Stardive — Jarvis na iPhonie (rolka 18.12.2026, odłożone)

Źródło: https://www.instagram.com/p/DhGAIhSh5Pq/, repo github.com/DanielOu1208/stardive (Apache-2.0, ~317 ★).
Głosowy agent klikający po iPhonie, 3 s na anulowanie ryzykownych akcji. Wymaga Xcode 27, iOS 27,
Developer Mode, kabla do Maca i płatnego OpenRoutera; nie działa offline. Na razie nie — najwyżej na zapasowym telefonie.
