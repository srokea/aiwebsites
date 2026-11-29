# Rolki: Jarvis + testy aplikacji (29.11.2026, 2 przejrzane)

## Kandydaci

### 1. Lista „co zrobi prawdziwy użytkownik” do testów stron i RSaaS
- źródło: https://www.instagram.com/reel/DgKTVnOyUyA/, Arshan Adili
- werdykt: **HIT** — konkretna lista 12 przypadków brzegowych, każdy realny. Sama rolka
  to haczyk na „comment TEST”, ale lista na ekranie jest pełna i wystarcza.
- lista: podwójne kliknięcie „zapłać”, imię na 40 znaków, plik 10 GB, telefon z myślnikami,
  aplikacja w dwóch kartach, usuń konto i załóż ponownie, ujemny wiek, data urodzin
  w przyszłości, link wysłany komuś niezalogowanemu, zdjęcie HEIC, mieszkanie w adresie,
  klik zanim strona się załaduje.
- stan RSaaS (sprawdzone w kodzie): podwójne kliknięcie blokuje `state.submitting`
  w `client/booking.js` + `reservations_no_overlap` w bazie; telefon normalizowany
  (`client/phone.js`); link odwołania działa bez logowania (token).
- gdzie u nas: dopisać jako sekcję „test złośliwego użytkownika” do `replica-test`
  (RSaaS) i do listy kontrolnej przed publikacją w `web-design` / `deploy-cloudflare`
  (formularze kontaktowe na stronach klientów). Przełożone na nasze realia: polskie znaki
  i długie nazwiska, telefon z +48 / spacjami / myślnikami, rezerwacja na wczoraj i za rok,
  dwie karty na ten sam termin, wolny internet (3G w telefonie), JS wyłączony / blokery.
- pewność: wysoka.

### 2. Atticus — głosowe sterowanie komputerem
- źródło: https://www.instagram.com/reel/DgK6nzqR6br/, Zack | AI Tips
- werdykt: **ŚRODEK** — projekt istnieje (github.com/SaarthurR/atticus-mac, MIT), ale rolka
  przesadza: oficjalnie tylko macOS 26+, Windows tylko przez nieoficjalny fork
  (FindlayHi/atticus-windows). „Zastąpił Jarvisa” i „steruje całym komputerem” to haczyk
  na „comment ATTICUS”.
- co z tego jest cenne dla `Jarvis PC` (to nie skill agencji, tylko lekcja architektury):
  - proste komendy wykonuje lokalnie, bez modelu (otwórz apkę, tryb skupienia),
  - zadania wymagające AI idą przez Claude Code na abonamencie Pro/Max, nie przez API na tokeny,
  - czytanie ekranu tylko na żądanie, nie w pętli.
- pewność: średnia (opis z wyszukiwarki, kodu nie czytałem).

Źródła: https://github.com/rajnandan1/atticus, https://www.everydev.ai/tools/atticus-mac,
https://completeaitraining.com/news/atticus-adds-voice-controlled-desktop-actions-to-claude-on/

### 3. Mirroir MCP — Claude Code steruje iPhonem
- źródło: https://www.instagram.com/reel/Dfz2lQ-PKEC/, Nick Saraev (+ DM po komentarzu „PHONE”)
- werdykt: **ŚRODEK ogólnie, KIT dla nas dziś** — narzędzie jest prawdziwe
  (github.com/jfarcand/mirroir-mcp, instalacja `npx -y mirroir-mcp`, ok. 33 narzędzia MCP:
  zrzut, tap, swipe, pisanie), ale działa wyłącznie przez iPhone Mirroring w macOS 15+.
  Bez Maca nie ruszy. DM to typowy lejek: darmowy link + sprzedaż płatnej społeczności (Maker School).
- co realne: sterowanie zwykłym iPhonem bez jailbreaka i Xcode, blokada wybranych apek (Wallet, bank).
- co przesadzone: „cały telefon obsłużony przez AI” — każdy krok to zrzut ekranu dla modelu,
  więc wolno i drogo, dokładnie problem z Jarvisa.
- najcenniejsza idea (z ich strony, nie z rolki): **„nagraj raz z modelem, odtwarzaj bez modelu”** —
  agent raz przeklikuje zadanie, zapisuje kroki, potem powtórka idzie bez tokenów.
  Ten wzorzec pasuje do Jarvisa na Windowsie.
- dla agencji: testy stron klientów na prawdziwym Safari w iPhonie — fajne, ale tylko z Makiem;
  dziś wystarcza `scripts/screenshot.mjs` (emulacja mobile).
- pewność: średnia (opis z katalogów MCP i ich strony, kodu nie czytałem).

Źródła: https://github.com/jfarcand/mirroir-mcp, https://glama.ai/mcp/servers/jfarcand/mirroir-mcp

### 4. AI Overview Google — „/search, 12 agentów, będziesz pierwszy”
- źródło: https://www.instagram.com/reel/DfumNiRPSZV/, Champ McCorkle
- werdykt: **ŚRODEK** — kierunek prawdziwy (Google pokazuje odpowiedź AI nad wynikami, firmy
  spoza niej tracą klientów), ale „/search” to skill autora za komentarz, a „Claude zmusi Google,
  żeby pokazał cię pierwszego” to bujda. Nie znalazłem tego skilla publicznie; podobne otwarte:
  AgriciDaniel/claude-seo (`/seo`, w tym `seo-local`, GEO), garrettjsmith/localseoskills.
- co realne (i u nas w większości jest w `local-seo`): opinie, osobne podstrony usług,
  odpowiedzi na pytania, które klienci naprawdę zadają, spójne dane firmy.
- czego nam brakuje: sekcji „widoczność w odpowiedziach AI” w `local-seo` — FAQ z prawdziwych
  pytań klientów (z opinii, z Booksy, od właściciela), konkretne odpowiedzi w treści (ceny,
  dzielnice, godziny, czas trwania), opisy usług zamiast haseł, sprawdzenie, co Google AI / ChatGPT
  mówią o kliencie i konkurencji („barber Bełchatów”).
- pewność: średnia.

### 5. Który model do czego („kuchnia z 4 kucharzami”)
- źródło: https://www.instagram.com/reel/DfhdW3cMmOD/, Daniyar Kazi
- werdykt: **HIT, ale już to mamy** — tabela routingu w CLAUDE.md robi dokładnie to (planowanie
  najdroższy, budowa średni, wyszukiwanie i boilerplate najtańszy, review inny model).
  Brakowało reguły, kiedy główna sesja ma sama zlecać — dopisane w CLAUDE.md 29.11.

Źródła: https://github.com/AgriciDaniel/claude-seo, https://github.com/garrettjsmith/localseoskills

### 6. MiroFish — test pomysłu na tysiącach sztucznych klientów
- źródło: https://www.instagram.com/reel/De79iAII-8K/, Timur Gorin
- werdykt: **ŚRODEK** — repo prawdziwe i popularne (666ghj/MiroFish, AGPL-3.0, ok. 80 tys. gwiazdek,
  pod spodem OASIS z CAMEL-AI), ale to symulacja opinii, nie badanie rynku. AI-persony mówią to,
  co model myśli o ludziach, a nie co zrobi dentysta z Bełchatowa z portfelem w ręce.
- koszt: każda postać × każda runda = wywołanie modelu (1000 postaci × 50 rund ≈ 50 tys. wywołań),
  plus Zep Cloud. Twórcy sami radzą zaczynać od < 40 rund. Na RTX 3060 przez lokalny model
  (OpenAI-compatible) da się, ale model 7B to słabi „klienci”.
- do czego może się przydać przy większych projektach: tani pierwszy przesiew argumentów
  i obiekcji (np. DSaaS: „dlaczego gabinet nie kupi?”), przed rozmowami z prawdziwymi ludźmi —
  nigdy zamiast nich. To samo da się zrobić taniej: jeden prompt „zagraj 10 różnych właścicieli
  gabinetów i zgłoś obiekcje”.
- pewność: średnia (opisy z sieci, nie uruchamiałem).

Źródła: https://dev.to/beitroot/mirofish-the-open-source-swarm-intelligence-engine-that-simulates-the-future-2h21,
https://cms.research.wpp.com/?p=1700, https://yourstory.com/ai-story/mirofish-ai-explained-hype-vs-reality
