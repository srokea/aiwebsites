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
