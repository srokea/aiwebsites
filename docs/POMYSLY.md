# Pomysły na później

> Ścieżki `reels/…` i `META-GLASSES.md` prowadzą do folderu Prywatne-Jarvis (poza tym repo, przeniesione 19.12.2026).

Rzeczy, do których warto wrócić. Każdy wpis: co to, po co nam, co blokuje.

## Agent Reach (dostęp Claude'a do YouTube'a, Reddita, X i innych)

- **Co to:** [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach), MIT. Daje agentowi
  czytanie i przeszukiwanie kilkunastu serwisów bez płatnych API.
- **Po co nam:** research przed rozmową z klientem (co o firmie piszą ludzie), szukanie inspiracji,
  podglądanie, co działa u konkurencji w danej niszy.
- **Jak bezpiecznie:** tylko źródła publiczne, bez logowania (YouTube, Reddit, GitHub, RSS).
- **Czego nie robić:** część zalogowana (Instagram, LinkedIn, X) działa na kopii sesji z Chrome.
  Te serwisy banują konta za automaty, więc jeśli już, to na koncie zapasowym, nigdy na firmowym.
- **Stan:** niezainstalowane. Do sprawdzenia, czy da się włączyć same publiczne źródła.

## last30days (skill: co rośnie na Reddicie, X, YouTube i TikToku) — pod markę osobistą

- **Co to:** [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill), skill do
  Claude Code (~80k gwiazdek). Zbiera posty z ostatnich 30 dni i układa tematy wg zaangażowania.
  Przykład: `last30days what's exploding in AI?` → do 10 rosnących tematów z liczbami.
- **Po co nam:** marka osobista w przyszłości — tematy na rolki/posty, zanim się przejedzą.
  Nie do stron klientów.
- **Uwaga:** „viral jutra” i „wykrywa niezapowiedziane produkty z patentów” to obietnice z rolki,
  bez dowodu. Rdzeń (ranking tego, co już rośnie) prawdopodobnie działa.
- **Przed instalacją:** przeczytać README — jakie klucze API (X i TikTok zwykle płatne/ograniczone),
  koszt na zapytanie, co wysyła na zewnątrz. Klucze do `.env`, nigdy do repo.
- **Stan:** niezainstalowane. Źródło: rolka https://www.instagram.com/reel/DgiM1K6JVHc/ (raport 2026-12-04).
  Pokrewne: Agent Reach wyżej (też czyta Reddit/X/YouTube) — wybrać jedno.
- **Porównanie z Agent Reach (9.12.2026):** wygrywa last30days. Aktywny (commit 7.12.2026), instalacja jako plugin Claude Code, bez kluczy działa Reddit, HN, GitHub, Polymarket; opcjonalnie Brave Search (2000 zapytań/mies. za darmo). Na start: bez kluczy i bez logowania do Reddita/X. Agent Reach (CLI w Pythonie) ma sens tylko dla publicznych kanałów; kanały z logowaniem kopiują sesję z Chrome i grożą banem, więc nigdy na koncie firmowym. Do leadów i tak lepszy nasz `leady.mjs`.

## Mirroir MCP (Claude Code steruje iPhonem przez MacBooka)

<!-- ODNOGA JARVISA: to ma być boczny skill Jarvisa („side Jarvis skill”), nie osobne narzędzie agencji.
     Przy budowie Jarvisa dodać jako jego moduł łączący MacBooka z iPhonem (przez MCP).
     Pokrewny moduł Jarvisa na Macu: CallJarvis (nagrywanie cold calli → brief → Przypomnienia/Kontakty/ntfy). -->

- **Odnoga Jarvisa:** docelowo boczny skill Jarvisa (łącznik MacBook ↔ iPhone), dodać przy jego budowie.
- **Co to:** [jfarcand/mirroir-mcp](https://github.com/jfarcand/mirroir-mcp), otwarte. Serwer MCP,
  który przez iPhone Mirroring w macOS 15+ robi zrzuty ekranu telefonu, tapy, swipe'y i pisze.
  Zwykły iPhone, bez jailbreaka i Xcode. Instalacja: `claude mcp add --transport stdio mirroir -- npx -y mirroir-mcp`
  (pierwsze uruchomienie prosi o uprawnienia *Nagrywanie ekranu* i *Dostępność*). Źródło: rolka z 29.11
  (`reels/raporty/2026-11-29-jarvis-i-testy.md`).
- **Po co nam:** rzeczy, które są tylko w aplikacjach na telefon i nie mają API (Booksy Biz,
  aplikacja Instagrama, wizytówka Google w apce), test stron klientów na prawdziwym Safari w iPhonie,
  powtarzalne przeklikiwanie. Na GitHub nie jest potrzebne — tam Claude ma już `gh` w terminalu.
- **Warunek:** działa tylko na MacBooku (Nikodem ma), nie na PC z Windowsem. Sesja Claude Code musi
  chodzić na Macu.
- **Jak bezpiecznie:** od razu zablokować w konfiguracji Wallet, bank, menedżer haseł, apki z kodami
  2FA. Wszystko, co wychodzi na zewnątrz (publikacja, wiadomość, zmiana konta), dalej tylko po zgodzie
  w rozmowie — tak samo jak `wrangler deploy` czy `git push`.
- **Koszt:** każdy krok to zrzut ekranu dla modelu, więc drogo przy długich zadaniach. Szukać trybu
  „nagraj raz, odtwarzaj bez modelu” (ich strona to obiecuje) do rzeczy powtarzalnych.
- **Stan:** niezainstalowane. Pierwszy krok: instalacja na MacBooku i test na jednym prostym zadaniu.

## Okulary Meta + Claude (VisionClaude / własna aplikacja na przycisk)

<!-- ODNOGA JARVISA: moduł „oczy” Jarvisa, obok Mirroir (MacBook ↔ iPhone). -->

- **Odnoga Jarvisa:** moduł „oczy”: okulary → telefon → Claude. Dodać przy budowie Jarvisa, obok Mirroir.
- **Co to:** [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT) łączy Ray-Ban Meta
  i iPhone'a z Claude Code przez MCP. Tylko głos, bez ekranu Display, wymaga Maca. Rolka z 4.12
  (`reels/raporty/2026-12-04-linki.md`).
- **Nasza wersja (lepsza):** własna aplikacja na przycisk zamiast głosu. Klik na oprawce → zdjęcie →
  Claude API z trybem ustawionym wcześniej (np. „spacer: przyroda”) → tekst na ekranie Display albo głos.
  Baza: oficjalny przykład „Display Access App” z SDK Mety. Sprawdzić najpierw Web Apps na Display —
  może wystarczy strona na Cloudflare zamiast aplikacji iOS.
- **Raport i ryzyka:** `META-GLASSES.md` (region, gwarancja, korekcja, ceny).
- **Stan:** konto deweloperskie zweryfikowane, okularów jeszcze nie ma. Kroki w `TODO.md`.

## Umami (statystyki odwiedzin dla klientów)

- **Co to:** statystyki bez cookies, na naszym serwerze.
- **Po co nam:** „w tym miesiącu stronę odwiedziło 340 osób" to argument przy przedłużaniu abonamentu.
- **Co blokuje:** musi być dostępne z internetu (publiczny adres w tunelu Cloudflare), a każda strona
  klienta dostaje skrypt i dopisek w polityce prywatności.

## Licznik opinii z Booksy

- Część klientów pokazuje na stronie opinie z Booksy, a nie z Google. Booksy nie ma otwartego API.
- Do sprawdzenia: czy klient może dać nam dostęp partnerski albo czy wystarczy ręczna aktualizacja
  raz w miesiącu.

## Automatyczne odpowiedzi na opinie (wersja 2 „Opinii Google")

- Wymaga wniosku o dostęp do API wizytówki Google (wizytówka zweryfikowana od 60 dni).
- Sens dopiero po pierwszym płacącym kliencie na wersję 1.

## Dziennik projektowy stron (przed → po → czego się nauczyliśmy)

- **Co to:** przy każdej nowej stronie klienta Claude zapisuje trzy rzeczy:
  1. **przed:** zrzuty (`scripts/screenshot.mjs`, mobile + desktop) pierwszej wersji, czyli tego,
     co wyszło po pierwszym prompcie;
  2. **poprawki:** każda uwaga użytkownika w trakcie, jednym zdaniem i z kategorią (kolor,
     typografia, odstępy, zdjęcia, teksty, układ, mobile), plus co Claude zmienił w odpowiedzi;
  3. **po:** zrzuty wersji oficjalnej, tej opublikowanej przez `/ship`.
- **Po co nam:** dziś te lekcje giną razem z rozmową. Częściowo robiliśmy to ręcznie, bo
  `design/SNIPPETS.md` powstał z próśb powtarzanych przy kilku klientach. Dziennik robi to
  systematycznie: widać, jak bardzo pierwsza wersja odbiega od tego, co chcesz.
- **Przegląd:** co jakiś czas (np. raz w miesiącu albo co 5 stron) komenda, np. `/design-lekcje`,
  albo agent czyta wszystkie dzienniki i szuka wzorców. Przykłady:
  - „przy 4 z 6 stron prosiłeś o mniejsze nagłówki na telefonie”;
  - „zdjęcia z Booksy zawsze trzeba było kadrować”.
  Z tego robi propozycje poprawek do `web-design/SKILL.md`, `design/DESIGN.md`,
  `design/STYLES.md` albo `design/SNIPPETS.md`. Wchodzą dopiero po zgodzie, jak każda zmiana
  skilli według CLAUDE.md. Miara sukcesu: z czasem mniej poprawek na stronę.
- **Jak zbudować:**
  - Dziennik w `design/dziennik/<klient>/`, nie w folderze klienta, żeby nic nie trafiło na
    serwer przy publikacji. W środku `log.md` oraz `przed/` i `po/` ze zrzutami.
  - W skillu `web-design` dopisek: po pierwszej wersji zrób zrzuty „przed”, a przy każdej
    uwadze dopisz linię do `log.md`.
  - W `/ship`: zrzuty „po” i zamknięcie dziennika.
  - Nowa komenda przeglądu, najlepiej z agentem `reviewer` albo `researcher`, żeby nie czytać
    zrzutów w głównej sesji. Do zrzutów zwykle wystarczy tekst z `log.md`.
- **Uwaga:** zrzuty ważą kilkaset KB na stronę. Do repo trafia `log.md` i zmniejszone zrzuty
  (np. tylko mobile), albo zrzuty zostają poza gitem.
- **Stan:** WDROŻONE 9.12.2026 — `design/dziennik/` (README, LEKCJE.md), krok w `web-design`
  i `/ship`, komenda `/design-lekcje`. Pierwszy przegląd zrobiony wstecz na gotowych stronach.

## Karta stałego klienta w portfelu telefonu (skalowanie marek)

**Od 1.01.2027 to projekt:** kroki i zakres w [KARTY-LOJALNOSCIOWE.md](KARTY-LOJALNOSCIOWE.md).

- **Co to:** klient dotyka stojaka NFC przy kasie i karta lojalnościowa trafia do Apple/Google Wallet
  zamiast papierowych pieczątek. Właściciel wysyła na kartę powiadomienia („wolne terminy w czwartek”).
  Ten sam stojak może prowadzić też do opinii Google.
- **Po co nam:** rozszerzenie „Opinii Google” i powód do wyższego abonamentu. Źródło: rolka z
  `reels/raporty/2026-12-09-linki.md` (amerykańska agencja, 150 $+ miesięcznie od klienta).
- **Dlaczego nie teraz:** na polski rynek lokalnych usług to przesada. Platforma (PassKit,
  Boomerangme) kosztuje ok. 40 $ miesięcznie, czyli więcej niż nasze 50 zł za opinie. Barberzy
  w mniejszych miastach mają często Booksy z własnym programem lojalnościowym. Powiadomienia to
  marketing, więc potrzebna jest zgoda klienta.
- **Kiedy wrócić:** przy skalowaniu marki: większe miasto, sieć salonów albo klient z dużą
  bazą stałych klientów. Najpierw zapytać 2–3 obecnych klientów, czy w ogóle używają pieczątek.
- **Dopisek (15.12.2026):** druga rolka o tym samym (Second Visit, `reels/_work/Dg3XFGfJTTt`):
  karta sama wyskakuje na ekranie blokady w pobliżu lokalu (lokalizacje zapisane w karcie Wallet).
  Działa, ale iOS pokazuje ją według własnych zasad, nie zawsze; „50 m” to marketing.
  Wymaga konta Apple Developer (99 $/rok) albo platformy typu PassKit/Passcreator.
- **Dopisek (1.01.2027), Android:** działa przez Google Wallet: karta lojalnościowa z API, do 3 powiadomień
  na dobę na kartę, podpowiedź w pobliżu lokalu (zasięg i treść ustala Google). Aplikacja dla klienta
  niepotrzebna, ale backend tak: pieczątki, karty w dwóch formatach, skaner dla obsługi. Najpierw próba
  u jednego klienta na gotowej platformie. Źródło: rolka DhibWN4BNvt (detailing, QR na dywanikach).

## Wizytówka firmy w ChatGPT (Business Hub) — pomysł na luty 2027

- **Co to:** profil firmy w ChatGPT, jak wizytówka Google: weryfikacja właściciela, statystyki
  wzmianek, kliknięć i tematów, przy których ChatGPT poleca firmę. OpenAI uruchomiło go
  10.11.2026 jako betę ([ogłoszenie](https://openai.com/index/introducing-businesses-chatgpt/)).
- **Po co nam:** jeśli zadziała dla usług lokalnych w Polsce, to druga wizytówka obok Google
  do dopisania w skillu `local-seo` i argument sprzedażowy („jesteście też w ChatGPT”).
- **Co blokuje:** to beta nastawiona na sklepy i feedy produktów, a dostępność w Polsce jest
  niepotwierdzona. Statystyki pokazują się dopiero powyżej progu ruchu.
- **W lutym sprawdzić:** czy da się założyć profil z Polski dla salonu bez produktów. Jeśli
  tak, zrobić to dla jednego klienta na próbę.

## Testerzy AI na telefonach przed oddaniem strony (bliższa przyszłość)

- **Co to:** [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers), w trybie
  „website”. Kilku agentów Claude, każdy z personą (np. starsza osoba z największym tekstem na
  małym iPhonie), otwiera stronę klienta w przeglądarce telefonu. Próbuje zadzwonić, zarezerwować
  i znaleźć cennik, a potem pisze raport ze zrzutami. Działa na GitHub Actions, wyniki są szyfrowane.
- **Koszt na stronę** (ich pomiary z 12.2026, po optymalizacji: Sonnet ok. 0,14 $ na agenta,
  Haiku ok. 0,03 $):
  - 5 person (4 z szablonu + nasza polska): ok. **0,70 $ na Sonnecie, 0,15 $ na Haiku**;
  - GitHub: 0 zł (publiczne repo, runnery Linux);
  - czas: 10–20 minut, w tle;
  - przy logowaniu subskrypcją Claude zamiast klucza API płaci się limitem, nie pieniędzmi:
    20 agentów zjadło całe okno 5-godzinne w ok. 15 minut, więc 5 agentów to ok. 1/4 okna;
  - jednorazowa konfiguracja: ok. 30 minut (repo + skrypt w Twoim terminalu + polska persona).
- **Ile to realnie zmienia:**
  - Przy prostej wizytówce niewiele: zrzuty, `reviewer` i Lighthouse łapią większość.
    Spodziewane kilka uwag na stronę, część fałszywych (agenci czasem źle czytają ekran).
  - Najwięcej daje przy formularzach i rezerwacji: DSaaS, RSaaS, strony z „Poproś o termin”.
    Tam agent przechodzi cały proces na małym ekranie z dużym tekstem, czego nikt z nas nie
    robi ręcznie.
  - W ich testach aplikacji 34 z 46 błędów nie dotyczyły dużego tekstu, tylko zepsutych ścieżek
    i cichych błędów.
- **Plan:** pilotaż na jednej stronie z formularzem (Perfect Smile). Jeśli raport znajdzie coś
  prawdziwego, krok w `/ship` dla stron z formularzem albo rezerwacją, Haiku domyślnie.
- **Stan (10.12.2026):** repo `xNickyy4/testery-ai` (publiczne, z szablonu), lokalnie `~/Documents/testery-ai`. Sekrety: `CLAUDE_CODE_OAUTH_TOKEN` (subskrypcja), `ARTIFACT_PASSPHRASE`. Klucz prywatny do raportów tylko na laptopie: `~/.mobile-agent-testers/xNickyy4_testery-ai.pem`. Polskie persony web: `halina` (68 lat, iPhone SE), `kuba` (spieszy się, Pixel 7). Uruchomienie: `gh workflow run agent-testers.yml -f web_personas=halina,kuba,tom -f android_personas=none -f ios_personas=none -f web_url=<adres> -f model=haiku`, wyniki: `bash scripts/collect.sh <run id>`. Push do tego repo: konto `xNickyy4` przez `gh` (git lokalnie loguje się jako `srokea`). Pilotaż: Perfect Smile 10.12.

## RSaaS: ustawienie systemu i szkolenie obsługi w cenie pakietu (9.12.2026)

- **W pakiecie „Strona + rezerwacje” (propozycja: 1500 zł na start + 349 zł/mies.; same rezerwacje ok. 800 zł + 249 zł/mies.):** ustawienie systemu (stoliki, plan sali, godziny, konta obsługi, powiadomienia na telefon) i szkolenie obsługi.
- **Szkolenie jako krótkie filmy, nie spotkanie:** osobno wersja na telefon (pionowa) i na komputer (pozioma), zmontowane jak prezentacja: co kliknąć i dlaczego, krok po kroku. Obsługa wraca do nich, kiedy chce, a nowy kelner uczy się sam.
- **Te same materiały na Instagram:** karuzela albo rolka „jak wygląda panel rezerwacji”. Szkolenie dla klienta jest od razu reklamą dla kolejnych restauracji.
- Nagrywane raz na demo (bez danych prawdziwych gości), aktualizowane przy większych zmianach panelu.
- Argument sprzedażowy: stała kwota, zero prowizji od gościa, ustawienie i szkolenie po naszej stronie.

## Alarm o awarii strony na WhatsAppie (Jarvis)

<!-- ODNOGA JARVISA: moduł powiadomień. -->
- Uptime Kuma (na serwerze, konfiguruje Sylwester od 10.12.2026) wykrywa, że strona klienta padła.
- W przyszłości Jarvis dostaje to zdarzenie (webhook z Kumy) i pisze na WhatsAppie: która strona, od kiedy nie działa i co pewnie jest przyczyną (domena, Cloudflare, błąd po wdrożeniu).
- Drugi komunikat, gdy strona wróci. Dodać przy budowie Jarvisa.

## Instagram agent skill (14 skilli do prowadzenia konta) — pod Instagram agencji

- **Co to:** repo `postzen-dev/instagram-agent-skill` (MIT): scenariusze rolek, opisy, plan tygodnia,
  ocena profilu, „humanizer”, komentarz → DM, publikacja i planowanie przez oficjalne API Instagrama.
  Nic nie wychodzi bez akceptacji. Źródło: rolka https://www.instagram.com/p/Dg5TWJEBNAR/ (15.12.2026).
- **Haczyk:** publikacja i DM idą przez PostZen (zewnętrzna usługa, pewnie płatna) — doczytać cennik.
- **Kiedy wrócić:** przy prowadzeniu Instagrama agencji. Wybrać jedno: to albo Postiz
  (rolka Nicka Saraeva z 12.12, `reels/raporty/2026-12-12-linki.md`).

## YouTube → skill: dwa modele i oznaczanie konfliktów

- **Co to:** `bradautomates/claude-video` daje Claude klatki + transkrypcję, Gemini (darmowy klucz
  z AI Studio) ogląda ten sam film natywnie. Obie wersje łączy się w jedną specyfikację z oznaczeniem
  linii: potwierdzone / jedno źródło / konflikt. Człowiek sprawdza tylko konflikty, potem
  `skill-creator` pisze skill. Źródło: rolka https://www.instagram.com/p/Dg3Lt6BqACy/ (15.12.2026).
- **U nas:** rolki już przerabia `scripts/reels.py`. Nowy jest tylko pomysł drugiego modelu
  i oznaczania konfliktów — dopisać do `reels-to-skills` przy dłuższych tutorialach z YouTube.
- **Do sprawdzenia:** repo (aktywność, wymagania) przed instalacją.

## AI recepcjonistka telefoniczna — DUŻY PROJEKT na przyszłość

- **Co to:** bot głosowy odbiera telefony firmy 24/7, zbiera dane (usługa, termin, dane klienta),
  umawia wizytę, wysyła SMS z potwierdzeniem i przełącza na człowieka, gdy klient chce albo pyta
  „czy jesteś AI?”. Źródło: rolka Freeflow https://www.instagram.com/p/Dg8KmkEghtm/ (15.12.2026),
  zbudowane na Bland AI (schemat rozmowy: powitanie → wolne terminy → szczegóły → usługi →
  SMS → zakończenie / przełączenie do człowieka). Autor ma repo + Notion po komentarzu „agent”.
- **Po co nam:** klienci (barberzy, salony, warsztaty) nie odbierają telefonów przy pracy.
  To najmocniejsza automatyzacja z dotychczasowych rolek i powód do wyraźnie wyższego abonamentu.
  Liczby z rolki (2000 $ + 500 $/mies.) to reklama, nie cennik.
- **Do sprawdzenia przed startem:**
  - jakość po polsku (Bland AI, alternatywy: Vapi, Retell, ElevenLabs Agents) i koszt minuty,
  - polski numer i przekierowanie przy nieodebranym połączeniu,
  - integracja z kalendarzem / Booksy (u wielu barberów rezerwacje są w Booksy),
  - prawo: informacja na starcie, że rozmawia AI; nagrywanie i transkrypcje rozmów = RODO
    (umowa powierzenia, okres przechowywania).
- **Jak budować:** duży projekt → `/orchestrate` (planner → builder → reviewer), pilotaż
  na jednym kliencie, potem szablon w `templates/automations/`.


## Lokalny model Qwen4 (darmowy, offline) — na długie i prywatne zadania

- **Co to:** Qwen4‑35B‑A3B (Apache‑2.0, darmowy także do pracy dla klientów), wersja Unsloth GGUF.
  3‑bitowa ok. 18 GB. `ollama launch claude --model qwen4` uruchamia Claude Code na lokalnym modelu,
  bez opłat za wiadomość. Źródło: rolka https://www.instagram.com/p/Dg95jCHx12W/ (15.12.2026).
- **Realnie:** słabszy od Claude'a przy pracy agentowej (3 mld aktywnych parametrów), „3 miesiące
  za Claude'em” to benchmarki. Do: opisy leadów, streszczenia, przeróbki tekstu, dane prywatne,
  zadania na noc. Nie do: projektowania stron klientów, trudnego kodu.
- **Sprzęt:** Mac M3 Pro 18 GB — ledwo (35B wolno, lepiej mniejszy wariant). PC (Win11, RTX 3060
  12 GB VRAM, 32 GB RAM, wg JARVIS.md) — 35B 3‑bit pójdzie (12 GB na karcie, reszta w RAM),
  to lepsza maszyna do tego niż Mac.
- **Plan:** test na jednym prawdziwym zadaniu (np. opisy 10 leadów) i porównanie z Haiku.
- **Pobrać zawczasu na PC (TRACE Act):** projekt ustawy w USA (H.R. 11301, 9.12.2026) — KYC na
  Hugging Face/GitHub przy pobieraniu m.in. chińskich modeli (Qwen, GLM, DeepSeek). Na razie tylko
  w komisji, ale pobranie nic nie kosztuje. Źródło: rolka https://www.instagram.com/p/Dgx8HN2xK6W/.
  - Qwen4‑35B‑A3B 3‑bit (Unsloth GGUF, ~18 GB) — główny,
  - jeden mniejszy 7–8B (szybki, cały w VRAM),
  - opcjonalnie wersja abliterated Qwen4 (bez odmów; zwykle trochę głupsza) — tylko jako ciekawostka,
    nie do Jarvisa ani rzeczy dla klientów. Tylko GGUF/safetensors, nigdy `.bin`/pickle od nieznanych autorów.
- **Magnitude zamiast/obok Ollamy:** `magnitudedev/magnitude` (Apache‑2.0, ~19,6k gwiazdek, aktywne,
  Windows + NVIDIA, Apple Silicon). Testuje sprzęt i poleca modele z prędkością i podziałem VRAM/RAM/SSD;
  przy modelach MoE trzyma najczęstszych ekspertów na karcie, resztę w RAM/SSD → Qwen4‑35B‑A3B na 3060
  powinien chodzić lepiej niż w Ollamie (niesprawdzone). Jednym kliknięciem do Claude Code.
  Giganty (DeepSeek 552B) działają, ale ~4 tokeny/s i ~250 GB dysku — nie do pracy.
  Źródło: rolka https://www.instagram.com/p/Dg89K3nJEkl/ (15.12.2026).
  **Na PC:** zainstalować, wziąć model polecony dla 3060, porównać z Qwen4 w Ollamie na tym samym zadaniu.

## Darmowe zamienniki płatnych narzędzi (open source) — z rolki 16.12.2026

Źródło: rolka https://www.instagram.com/reel/Dg-UofmIUpS/ (Emric | AI & Tech). „Darmowe” zwykle
znaczy: własny serwer albo i tak płatne API. Wzięte tylko HIT/ŚRODEK.

- **OpenWhispr** (zamiast Wispr Flow) — HIT. Dyktowanie do każdej aplikacji, lokalny Whisper, offline.
  Pójdzie na Macu M3. Najprostsze do sprawdzenia od ręki.
- **Chatwoot** (zamiast Intercom) — HIT. Jedna skrzynka: czat ze strony, mail, WhatsApp. Self-hosted.
  Dla agencji: potencjalna automatyzacja dla klientów („wszystkie wiadomości w jednym miejscu”).
  WhatsApp i tak przez płatne API Mety; RODO (dane klientów na naszym serwerze).
- **OpenSEO** (`every-app/open-seo`, zamiast Semrush) — ŚRODEK. Audyt strony za darmo, ma MCP do
  Claude Code; backlinki i pozycje przez płatne DataForSEO (płatność za użycie). Do audytów stron
  klientów i skilla `local-seo`.
- **Cap** (zamiast Loom) — HIT. Nagranie ekranu i link jednym kliknięciem. Np. filmik-prezentacja
  strony dla leada.
- **AppFlowy** (zamiast Notion) — HIT. Notatki z lokalnym AI. Dojrzałe, ale uboższe od Notion.
- **OpenProject** (zamiast Asana) — HIT, ale ciężki i na własnym serwerze. Raczej niepotrzebny.
- **Cal.diy** (`calcom/cal.diy`, zamiast Calendly) — ŚRODEK. Wersja Cal.com bez płatnych funkcji,
  autorzy: tylko do użytku prywatnego → nie dla klientów. Node + Postgres.

## Słownik dziedziny przed promptem (rolka 17.12.2026)

Źródło: rolka https://www.instagram.com/p/DhBhD_Psz4m/ (Olaf). Werdykt: ŚRODEK — pomysł dobry,
jego skill tylko za komentarzem „WORDS”.

- **Idea:** agent robi dobrze to, co umiesz nazwać. Zamiast „łatwiej przeciągać kropkę” → „increase
  the hit area” (16 px kropka, 44 px strefa dotyku).
- **U nas bez jego skilla:** przed zadaniem „wypisz 10 fachowych terminów z tej dziedziny z przykładem
  każdego”, albo mały własny skill robiący z zadania tablicę pojęć (termin → co znaczy → przykład).
- **Gdzie się przyda:** prompty o wyglądzie stron klientów (część słownictwa już jest w `impeccable`),
  nowe dziedziny (np. montaż wideo, SEO).

## Raport „kto czeka na moją odpowiedź” (rolka 18.12.2026)

Źródło: https://www.instagram.com/p/Dd_w9y5IYao/ (Manolli). Werdykt: ŚRODEK — ogólna lista nawyków,
ale ten jeden punkt da się zrobić od ręki.

- Claude przegląda Gmail + Kalendarz: kto czeka na odpowiedź (klienci, leady po cold callu), co się
  zaraz przeterminuje, follow-upy do wysłania. Szkice odpowiedzi, wysyłka tylko po zgodzie.
- Mamy już podpięty Gmail i Kalendarz — wystarczy prompt albo mały skill; potem ewentualnie co rano (/schedule).

## Widżety Claude na iPhonie (rolka 18.12.2026)

Źródło: https://www.instagram.com/p/DhEJDTOpFpn/. Werdykt: HIT — prawdziwa funkcja aplikacji Claude
(Pro+, iOS 26.4+), nic nie instalujesz.

- Dla nas: poranny brief (kalendarz, maile od klientów), licznik leadów/telefonów z arkusza, odliczanie
  do terminów oddania stron. Prosi się o to w aplikacji Claude na telefonie.

## Bezpieczeństwo webappek (rolki 19.12.2026, notatki w Prywatne-Jarvis/reels/baza/cyberbezpieczenstwo)

- **Decepticon** (20k★, Apache-2.0, Docker + klucz/subskrypcja, MCP do Claude Code) — agent-haker na NASZEJ lokalnej kopii webappki z danymi testowymi. Systemy klientów tylko za pisemną zgodą.
- **CodeRabbit Deep Scan** — płatny skan statyczny repo (~11 USD/skan), kod idzie do zewnętrznej firmy: najpierw własne repo, klienci po RODO/umowie.
- **20 sposobów na zepsucie aplikacji** — darmowa checklista QA (podwójne wysłanie, puste dane, dwie sesje, ponowna rejestracja).
- **Chatbot firmy na własnym modelu** — argument RODO dla klientów: mały model 4-bit lokalnie, dane do fine-tune to też dane klientów.

## Profil kontaktu dla każdego klienta i leada (22.12.2026)

- **Po co:** wiedzieć przy każdym kliencie, jak się z nim najlepiej kontaktować: dzwonić, SMS czy wiadomość (mail, WhatsApp, Messenger), i o jakiej porze. Studiujemy klientów zamiast zgadywać.
- **Co zapisujemy:** każdy kontakt (kanał, godzina, czy odpowiedział, po jakim czasie, ton odpowiedzi), preferencje powiedziane wprost („proszę pisać, nie dzwonić”), notatki z rozmów.
- **Z tego wynika:** rekomendacja przy kliencie w webappce, np. „najlepiej SMS, odpowiada wieczorem, nie lubi długich rozmów”. Na start regułowo (liczenie odpowiedzi na kanał i porę), później podsumowanie przez AI.
- **Klocki, które już są:** best time to call w webappce (20.12), CallJarvis DNA rozmowy (nagranie → przebieg rozmowy, obiekcje, ton) w Prywatne-Jarvis. Profil kontaktu ma je łączyć: DNA rozmów zasila profil klienta.
- **RODO:** to profilowanie, więc tylko dane potrzebne do współpracy, informacja w polityce prywatności, możliwość usunięcia na żądanie. Żadnych danych osobowych klientów w tym repo (repo publiczne), dane tylko w bazie webappki.
- **Stan:** pomysł.

## Cold Call: 30 pomysłów do wyboru (22.12.2026)

Nic z tego nie jest wprowadzone, wybierają Sylwester i Nikodem. Lista z uzasadnieniem i zaznaczaniem: https://claude.ai/artifact/QQqyBzcyuLNtNQQx81gHPA
(prywatna strona). Gwiazdka = zacząć od tego.

**Branże i firmy**

1. ⭐ **Dołóż nowe firmy z oceną 4:** Jedna komenda /leads z branżą i województwem, potem plik wgrywasz w ustawieniach niszy.
2. **Najpierw Instagram i Facebook bez Booksy:** Gotowy filtr „dzwoń najpierw” w niszy, włączony od wejścia.
3. **Fizjoterapeuci i masażyści:** Scraper już zna te branże. Zacznij od 30 firm i porównaj z kosmetyczkami.
4. **Weterynarze i groomerzy:** Weterynarze są w scraperze, groomerów trzeba dopisać.
5. **Mechanicy i detailing:** Dzwonić rano albo pod koniec dnia, w środku dnia mają ręce w aucie.
6. **Kalendarz sezonów:** Styczeń: trenerzy, dietetycy, fotografowie ślubni. Luty i marzec: kosmetyczki, ogrodnicy. Kwiecień: eventy. Sierpień: korepetytorzy.
7. **Inna oferta dla firm z Booksy:** Mówić o tym, czego Booksy nie daje: własny adres, wejście z Google, brak konkurencji obok. Rezerwacja dalej prowadzi do Booksy.

**Rozmowa**

8. **Powód telefonu w pierwszych zdaniach:** „Dzień dobry, Sylwester, robię strony dla salonów. Dzwonię, bo widziałem Pani profil na Instagramie i nie znalazłem strony.”
9. ⭐ **Uczciwe otwarcie z pytaniem o pół minuty:** „Nie znamy się, dzwonię z propozycją. Da mi Pani pół minuty i sama powie, czy to ma sens?”
10. **Mówimy tylko to, co prawda:** Własne miasto zamiast miasta klienta, „mogę przygotować” zamiast „przygotowałem”, voucher usunąć.
11. **Lepsza odpowiedź na „mam Facebooka”:** „I dobrze, niech zostanie. A gdy ktoś wpisze w Google kosmetyczka i miasto, to co zobaczy?” Potem cisza, niech odpowie.
12. **Cena z porównaniem:** Podać całość i co jest w środku. Klient zna Booksy za 145 zł netto miesięcznie, a może trafić na stronę z szablonu za 39 zł. Różnica: my robimy i poprawiamy za niego.
13. **Dwa terminy zamiast „kiedy wygodnie?”:** „Pasuje jutro o 17 czy w czwartek rano?” Apka podpowiada dwa wolne terminy z kalendarza.
14. **Osobne kwestie na drugą próbę:** Dwie krótkie gałęzie w schemacie: „dzwoniłem we wtorek” i „kiedy zastanę szefową?”.

**Apka**

15. ✅ **Tryb dzwonienia (zrobione 23.12.2026):** Jedna firma na ekranie, duże „Zadzwoń”, cztery wyniki do kliknięcia i od razu następna.
16. **Trzy próby i koniec:** Kto nie odebrał, wraca sam po 2 i 5 dniach o innej porze. Po trzeciej próbie schodzi z listy.
17. **Powód odmowy jednym kliknięciem:** Cztery guziki: cena, ma stronę, nie teraz, nie ta osoba. Raz w tygodniu Claude pokazuje, co przeważa.
18. **SMS po rozmowie, gdy klient o niego prosi:** Gotowa treść z imieniem i przykładem strony z tej branży. Otwiera się w telefonie, wysyła człowiek.
19. **Lejek na tydzień:** Nowa część Statystyk. Dane już są w apce.
20. **Wspólna godzina dzwonienia:** Dwa stałe terminy w tygodniu w kalendarzu Was obu i licznik wspólny na ten czas.
21. **„Nie dzwonić więcej”:** Osobne oznaczenie numeru, które działa we wszystkich niszach i przy wgrywaniu pliku.
22. **Podyktuj, co było w rozmowie:** Mówisz jedno zdanie, Claude ustawia status, termin i notatkę, a Ty zatwierdzasz.
23. **Nazwa firmy, gdy ktoś oddzwania:** Apka wpisuje obdzwonione firmy do wspólnych kontaktów „MMates”. Dzwoni firma, a na ekranie jest jej nazwa.
24. **Porównanie dwóch otwarć:** Połowa firm dostaje wersję A, połowa B. Po około 100 rozmowach na wersję apka pokazuje różnicę.

**Sprzedaż i prawo**

25. **Szkic strony przed rozmową:** Jeden szablon na branżę, dane ze scrapera, prywatny link. Najpierw tylko dla umówionych.
26. **Wizyta z kartą NFC jako pierwsze wejście:** Zostawiasz kartę i pytasz o zgodę na telefon. Zgodę z datą zapisuje apka.
27. ⭐ **Polecenia od obecnych klientów:** Miesiąc abonamentu gratis za firmę, która podpisze umowę. Klient sam pyta znajomego, czy możemy zadzwonić.
28. **Opinie Google jako druga usługa:** Dopisać do każdej oferty i pokazać obecnym klientom przy najbliższej rozmowie.
29. **„Sprawdź swoją firmę” na naszej stronie:** Scraper już to liczy. Link na Instagramie, w stopkach stron klientów i na kartach.
30. ⭐ **Godzina u prawnika:** Trzy pytania: pierwszy telefon do jednoosobowej firmy, dowód zgody ustnej, skąd wolno brać numery.

**Prawo:** od 10.11.2024 art. 398 Prawa komunikacji elektronicznej wymaga wcześniejszej zgody na telefon i SMS
marketingowy, bez wyjątku dla firm. Kara do 3% przychodu albo do 1 mln zł (art. 446 ust. 5, Dz.U. 2024 poz. 1221).
Dlatego pomysł 30 przed większym dzwonieniem.

**Więcej agentów?** Na razie nie. Dziewięciu naszych pokrywa całą robotę, a każdy kolejny zjada limit.

## Vouchery kupowane na stronie, kod przychodzi mailem (28.12.2026)

- **Co to:** klient salonu wybiera na stronie kwotę, płaci BLIK-iem albo kartą i od razu dostaje mail
  z voucherem w PDF i unikalnym kodem. Salon ma listę voucherów z przyciskiem „wykorzystany”.
- **Dla kogo:** pierwsza Atelier Piękna (sekcja „Voucher” już jest, dziś zakup kończy się telefonem).
  Potem ten sam moduł dla innych salonów.
- **Jak:** Stripe Payment Link → webhook → Cloudflare Worker + baza D1 → mail z kodem. Kod losowy,
  webhook z weryfikacją podpisu, ta sama wpłata nigdy nie tworzy dwóch voucherów, lista za logowaniem.
- **Koszt:** cel 0 zł/mies. na darmowych limitach (limit maili do sprawdzenia). Prowizja Stripe za BLIK:
  1,6% + 1 zł, czyli 4,20 zł przy 200 zł (cennik z 28.12.2026).
- **Prostsza wersja na start:** sam Payment Link; salon dostaje mail o wpłacie i wysyła voucher ręcznie.
- **Co blokuje:** rozmowa z salonem (Nikodem dzwoni), konto Stripe na firmę salonu, kwoty, mail na zamówienia,
  regulamin ze zwrotem w 14 dni, ważność (dziś 3 miesiące, proponujemy 6–12), rozliczenie u księgowej.
- **Stan:** pomysł, nic niezbudowane. Nie zaczynać przed rozmową z salonem.

## Nudne automatyzacje dla produkcji i magazynów (rolka 1.01.2027, sprzedaż na przyszłość)

- **Co to:** zamiast chatbotów i recepcjonistek sprzedawać firmom produkcyjnym i magazynom usunięcie ręcznej
  roboty, np. ktoś przepisuje te same dane do kilku systemów. Źródło: rolka DhjXXpWhe-d (Steven Law).
- **Po co nam:** mniejsza konkurencja i większe budżety niż przy stronach. Kwoty z rolki (13 000 $ + 3 200 $/mies.)
  są bez dowodu.
- **Pytanie do rozmowy:** „co u was ktoś przepisuje ręcznie z jednego programu do drugiego?”.
- **Dlaczego nie teraz:** integracje z cudzymi systemami, dane firmowe, umowa i stałe utrzymanie.
- **Stan:** pomysł.
