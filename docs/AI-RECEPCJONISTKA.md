# AI recepcjonistka — porównanie platform i plan testu

Stan na 19.12.2026. Ceny ze stron producentów (linki przy platformach), pobrane 19.12.2026. Kurs do przeliczeń: przyjęte 1 USD = 4 zł (założenie, nie sprawdzone). Konta nie były zakładane. „nie znaleziono” = nie ma tego na publicznych stronach/dokumentacji (nie znaczy, że nie istnieje).

## Tabela skrótowa

| | Vapi | Retell AI | Bland AI | ElevenLabs Agents | Fonio (PL) | Synthflow |
|---|---|---|---|---|---|---|
| Koszt/min (całość) | ok. $0,10–0,14 | ok. $0,105–0,13 | $0,12–0,14 + telefonia | $0,08 + LLM + telefonia (w pakiecie taniej) | ok. 0,40–0,48 zł (pakiet 1000 min) | nie publikuje |
| Polski potwierdzony | STT tak (Deepgram), reszta zależy od wyboru | nie znaleziono | nie znaleziono | nie znaleziono wprost (31 języków w UI) | tak (strona po polsku) | nie znaleziono |
| UE dane | osobny region EU (Frankfurt) | brak (wg forum, 2026) | tylko Enterprise | tylko Enterprise | nie znaleziono (do pytania) | „regional data handling” na zapytanie |
| Trial | $5 | $10 | 2 kredyty + numer, bez karty | Free: 15 min/mc | nie znaleziono | brak |

## Platformy

### Vapi — https://vapi.ai/pricing (19.12.2026)
- Cena: hosting $0,05/min + STT Deepgram ok. $0,0095 + LLM $0,008–0,045 + TTS (ElevenLabs) $0,015–0,024 + telefonia dostawcy $0,0055–0,014 (Twilio/Telnyx/Vonage). Razem ok. $0,10–0,14/min (moje podsumowanie widełek ze strony). Telefonia/SIP/WebRTC Vapi jest darmowa. Core $29/mc, Pro min. $999/mc.
- Trial: $5 kredytu. Dodatkowa współbieżność $10/linia/mc.
- Polski: Deepgram Nova-3 ma polski (`pl`, ulepszony model, wrzesień 2026: https://developers.deepgram.com/changelog/2026/9/3). Głosy PL zależą od wybranego TTS (ElevenLabs wielojęzyczny) — jakość trzeba sprawdzić testem. Opóźnienia: nie znaleziono oficjalnej liczby.
- UE: osobny stack https://api.eu.vapi.ai i sip.eu.vapi.ai (https://docs.vapi.ai/security-and-privacy/eu-region); wg supportu Frankfurt, ale domyślni dostawcy (np. OpenAI) mogą iść do USA — pod pełne EU trzeba własnych kluczy. DPA: źródła sprzeczne (forum: brak / tylko enterprise) — do potwierdzenia mailem. Brak DPF. ZDR w Core+.
- Nagrywanie/informacja dla dzwoniącego: dokumentacja GDPR nie opisuje (nie znaleziono) — informację trzeba dać w prompcie powitania.
- Numery PL: SIP trunk działa (sip.eu.vapi.ai); numer +48 przez Twilio/Telnyx (Twilio PL wymaga dokumentów firmy, NIP/REGON, adres lokalny dla numerów stacjonarnych; mobilne +4873/79, bezpłatne +48800: https://www.twilio.com/en-us/guidelines/pl/regulatory). Przekierowanie z istniejącego numeru: u operatora klienta (CFNR/CFB na numer SIP) — standardowe, ale nie znaleziono nic Vapi-specyficznego.
- Kalendarz: Google Calendar/Cal.com przez narzędzia/webhooki (nie sprawdzane w tej rundzie — nie znaleziono w pobranych stronach). Booksy: brak publicznego API dla firm trzecich nie potwierdzone/zaprzeczone — nie znaleziono.

### Retell AI — https://www.retellai.com/pricing (19.12.2026)
- Cena: $0,07–0,44/min. Voice infra $0,055 + LLM (Tell-1 $0,035; GPT od $0,0016; Claude od $0,0032; Gemini od $0,008) + telefonia $0,015/min (Twilio/Telnyx US), własny SIP bez opłaty; numer $2/mc. Przykład na stronie: $0,105/min. Rozliczanie co do sekundy, wliczając ciszę.
- Trial: $10, 20 równoległych rozmów gratis.
- Polski: strona języków nie wymienia (https://docs.retellai.com/agent/language) — sprawdzić w UI/`language-support`. Nie znaleziono.
- RODO: „GDPR compliant, SOC2”; pełnej rezydencji UE brak (wg pracownika Retell na forum, kwiecień–maj 2026: https://community.retellai.com/t/retell-nis2-is-full-eu-data-residency-actually-possible/2541); transfery na SCC. DPA: istnieje wątek o subprocesorach/DPA (https://community.retellai.com/t/eu-client-gdpr-compliance-data-residency-subprocessors-dpa-full-breakdown-questions-for-the-team/2332) — nie czytałem szczegółów.
- Numery/kalendarz/Booksy: nie znaleziono (własny SIP — tak, bez opłaty).

### Bland AI — https://www.bland.ai/pricing (19.12.2026)
- Start $0,14/min (bez abonamentu, 10 równoległych), Build $0,12/min + $299/mc. Stawka obejmuje LLM+STT+TTS; telefonia osobno (własny operator albo Twilio po koszcie). Data residency/BAA tylko Enterprise.
- Trial: bez karty, numer inbound wart $15/mc.
- Polski, RODO, kalendarz: nie znaleziono. Nastawiony na outbound/USA — dla naszego case’u najmniej pasuje.

### ElevenLabs Agents — https://elevenlabs.io/pricing/agents (19.12.2026)
- Plany (min. rozmów w pakiecie): Free $0/15 min; Starter $6/75; Creator $22/275; Pro $99/1238; Scale $299/3738; Business $990/12375. Ponad pakiet $0,08/min; burst $0,16. LLM rozliczany osobno po koszcie, telefonia po koszcie (własny Twilio/SIP, bez marży ElevenLabs).
- Polski: strona nie wymienia wprost; „31 języków” w ustawieniach agenta — potwierdzić w UI. TTS ElevenLabs zwykle najlepiej brzmiący po polsku (moja ocena, do potwierdzenia testem).
- Gotowy produkt „Reception AI”: https://elevenlabs.io/pl/reception (bez cen na stronie, nie znaleziono).
- UE: rezydencja danych tylko Enterprise (https://elevenlabs.io/blog/introducing-european-data-residency); czy obejmuje Agents — nie wynika z artykułu. Zero-retention opcjonalnie.
- Kalendarz/Booksy: nie znaleziono w pobranych stronach (narzędzia/webhooki).

### Fonio (polski/UE rynek) — https://www.fonio.ai/pl/zastosowania/obsluga-telefoniczna/ (19.12.2026)
- Gotowy produkt, nie platforma deweloperska. Plan Individual: 479 zł netto/mc (399 zł rocznie), 1000 min + numer telefonu. Deklaruje 500–900 ms, rezerwacje/przekładanie/anulowanie, 35+ języków (w danych strukturalnych 60+). Wdrożenie przez agencję: 5000–15 000 € (wg ich strony — czyli tyle biorą konkurenci agencji).
- RODO/serwery/DPA/integracja Booksy/Google: nie znaleziono na pobranej stronie. Trial: nie znaleziono.
- Wniosek: wzorzec ceny dla klienta. Aby z nami konkurować, nasza oferta musi być tańsza albo bardziej „pod branżę”.

### Synthflow — https://synthflow.ai/pricing (19.12.2026)
- Tylko enterprise, roczne umowy, brak cennika, brak trialu, zaczyna się od rozmowy scopingowej. GDPR w Trust Center, „regional data handling” na życzenie. Dla małych salonów odpada.

### Booksy AI Receptionist — https://biz.booksy.com/features/ai-receptionist
- Beta, angielski i hiszpański, przykłady z USA; działa w Booksy (grafik, klienci). Polska/polski: nie potwierdzone. Cena: nie znaleziono. To potencjalny konkurent/zagrożenie dla salonów na Booksy, nie narzędzie dla nas.

### Inne (tylko wspomniane w wynikach, nie sprawdzane)
- CloudTalk Rosie (ceny w EUR, np. 1490 €/rok): https://www.cloudtalk.io/pl/blog/rosie-ai-cennik-wirtualnej-recepcjonistki/
- AINORA (porównanie PL 2026, litewska): https://ainora.lt/pl/blog/najlepsi-asystenci-telefoniczni-ai-dla-firm-2026

## RODO i nagrywanie (wspólne dla wszystkich)
- Rola: klient (salon) = administrator, my/platforma = podmiot przetwarzający. Potrzebne: umowa powierzenia z klientem + DPA z platformą + lista subprocesorów (LLM, STT, TTS, telefonia). To jest największe ryzyko dla USA-owych platform.
- Informacja dla dzwoniącego na początku: „Dzień dobry, rozmawia Pani z asystentem AI salonu X, rozmowa może być nagrywana/transkrybowana w celu umówienia wizyty”. Bez nagrywania i trzymania audio, jeśli niepotrzebne — mniej kłopotu (transkrypt zamiast audio).
- Ten fragment to nie porada prawna; przed sprzedażą pierwszemu klientowi sprawdzić z prawnikiem wzór klauzuli.

## Plan testu (jeden scenariusz po polsku)

Scenariusz w jednej rozmowie / zestawie 4 połączeń:
1. Umówienie: „Chciałabym się umówić na farbowanie we wtorek po południu” (imię, usługa, termin, telefon).
2. Zmiana terminu: „Przełożę wizytę ze środy na piątek”.
3. Pytanie o cenę: „Ile kosztuje strzyżenie damskie z myciem?” (odpowiedź z bazy wiedzy).
4. Przerywanie: dzwoniący wchodzi w słowo w połowie zdania, zmienia zdanie, podaje godzinę „wpół do piątej”, numer telefonu cyframi po 3.

Co mierzyć (każda platforma, 10 powtórzeń każdego z 4 wariantów = 40 połączeń, jedna osoba + 2 głosy):
- Opóźnienie: czas od końca wypowiedzi do początku odpowiedzi (nagranie + audacity; cel < 1,2 s).
- Skuteczność STT: poprawność imion, godzin („wpół do piątej”), cyfr telefonu, nazw usług (% poprawnych).
- Naturalność polskiego TTS: ocena 1–5 od 3 osób, odmiana (imiona w wołaczu, liczebniki, godziny).
- Obsługa przerwań: ile razy AI przestaje mówić i słusznie reaguje.
- Zadanie wykonane: czy wizyta trafiła do kalendarza Google poprawnie (dzień, godzina, usługa).
- Koszt faktyczny/min z rachunku, nie z cennika.
- Halucynacje cen/godzin (ma mówić tylko z bazy).

Koszt testu: ok. 40 połączeń x 2 min = 80 min na platformę. Vapi/Retell/ElevenLabs ok. $8–11 na platformę, a trial ($5–15) prawie to pokrywa; numer polski dodatkowo kilka $ (Twilio, wymaga dokumentów firmy — zacząć od numeru US/testowego albo WebRTC, +48 dopiero po wyborze). Cały test na 3 platformach: ok. $20–35 (ok. 80–140 zł) + 3–4 h pracy.

## Rekomendacja: od czego zacząć
- Zacząć od Vapi (region EU, pełna kontrola nad doborem STT/LLM/TTS, SIP, własne klucze = lepsza kontrola nad transferami) i równolegle ElevenLabs Agents (najpewniej najlepszy polski głos, najtańszy start: Creator $22/275 min). Retell odpada jako pierwszy wybór przez brak rezydencji UE; Bland i Synthflow odpadają (cena/enterprise).
- Fonio traktować jako benchmark ceny i funkcji (kupić jeden miesiąc na test porównawczy, ok. 479 zł).
- Przed testem: napisać do Vapi i ElevenLabs o DPA i EU residency dla Agents (pytania z sekcji RODO).

## Szkic oferty (do weryfikacji po teście)
- Koszt własny salonu (założenie: 300 połączeń/mc x 2,5 min = 750 min x ok. $0,12 = $90 = ok. 360 zł/mc przy kursie 4 zł). Mały gabinet 150 połączeń = ok. 180 zł.
- Cena dla klienta: wdrożenie 1500–2500 zł jednorazowo (konfiguracja, baza cennika, kalendarz, numer, klauzule RODO) + abonament 590–790 zł/mc z 400–600 min w pakiecie, nadwyżka 1,20–1,50 zł/min.
- Marża: przy 690 zł i kosztach ok. 250–360 zł = ok. 330–440 zł/mc brutto na kliencie (ok. 50–60%), a po odjęciu supportu (1–2 h/mc) wciąż sensownie. Porównanie rynkowe: Fonio 399–479 zł (samoobsługa) i wdrożenie 5–15 tys. € przez agencje.
- Uwaga: to szkic na założeniach (kurs, liczba połączeń). Prawdziwe średnie minuty ze szkicem policzyć dopiero po teście i po 2–3 salonach pilotażowych.

## Do dopytania (nie znaleziono)
- DPA i region UE w Vapi, ElevenLabs Agents (Vapi: sprzeczne informacje; ElevenLabs: tylko Enterprise).
- Czy Retell i Bland obsługują polski (lista języków w UI).
- Integracja z Booksy: czy istnieje publiczne API dla partnerów; do wyjaśnienia z Booksy.
- Opóźnienie w praktyce (tylko test).
- Cennik i polska dostępność Booksy AI Receptionist.

## Test Vapi 19.12

Pierwszy test na darmowym trialu Vapi ($5) i ElevenLabs free. Bez numeru telefonu, bez kart, bez prawdziwych połączeń. Skrypty: `scripts/vapi/` (klucze tylko ze zmiennych środowiskowych `VAPI_API_KEY`, `ELEVENLABS_API_KEY`; `state.json` ma same ID, nie klucze). Surowe wyniki: `scripts/vapi/results.json`.

**Jak testowane:** Vapi Simulations (głosowy „AI tester" dzwoni do asystenta przez `vapi.websocket`: prawdziwe STT, LLM, TTS i pomiar opóźnień, bez telefonii). Tester: polski klient, głos Azure Marek, Deepgram pl. 4 scenariusze z planu (umówienie z „wpół do piątej" i numerem, zmiana terminu, cena + usługa spoza oferty + godziny w sobotę, klient przerywa i zmienia godzinę), oceniane przez strukturalne kryteria (LLM-sędzia) + opóźnienie.

**Konfiguracja asystenta:** STT Deepgram nova-3 `pl` (działa), LLM gpt-4.1-mini (temp. 0,3, max 200 tokenów), prompt: fikcyjny salon, cennik i godziny, informacja o nagrywaniu w pierwszej wypowiedzi, tylko z bazy. Trzy głosy: A = ElevenLabs Sarah, `eleven_flash_v2_5` (nasz klucz podpięty jako credential w Vapi, działa); B = Azure `pl-PL-ZofiaNeural` (bez credentiala); C = ElevenLabs Matilda, `eleven_multilingual_v2`.

| Głos | Symulacji | Zaliczone | Opóźnienie tury: mediana / p90 | Koszt targetu / min |
|---|---|---|---|---|
| A ElevenLabs flash | 8 (2 x 4 scen.) | 6 | 1195 ms / 1699 ms (64 tury) | $0,068 |
| B Azure Zofia | 8 | 6 | 1433 ms / 2654 ms (47 tur) | $0,077 |
| C ElevenLabs multilingual v2 | 4 (1 x 4) | 3 | 1601 ms / 1887 ms (21 tur) | $0,068 |

**Wnioski:**
- Opóźnienie (koniec wypowiedzi klienta, początek odpowiedzi): tylko A (flash) zbliża się do celu 1,2 s (mediana 1,2 s). B i C ok. 1,4–1,6 s. Zdarzają się piki 3–5 s (pojedyncze tury). Skład tury: LLM ok. 0,7 s, TTS ok. 0,5 s, endpointing ok. 0,5 s, STT ok. 0,2 s. Kandydaci do skrócenia: szybszy model/głos, krótszy endpointing (nie sprawdzane).
- Rozumienie (STT Deepgram pl): godziny „wpół do piątej" rozumiane poprawnie we wszystkich scenariuszach (16:30), numery 601 234 567 i 500 111 223 oraz imiona poprawne w transkryptach, usługi poprawne. Drobiazg: wielka litera „I" zamiast „i" w transkrypcie powitania (kosmetyka transkrypcji).
- Rola i baza: scenariusz „cena" 6/6: poprawne 120 zł, brak wymyślonej ceny keratynowego prostowania, godziny soboty 9:00-15:00. Zero halucynacji w tej próbie. Informacja o nagrywaniu poszła na starcie w każdej rozmowie.
- Umówienie i zmiana terminu: 9/10 zaliczonych (jedyny błąd: B, zmiana, tester rozłączył się w trakcie zdania asystenta). Scenariusz z przerywaniem: 1/5 zaliczony, ale we wszystkich 4 oblanych tester powiedział „do widzenia” zanim asystent skończył końcowe potwierdzenie (w jednym z nich B dodatkowo czytał numer cyfra po cyfrze z powtórzeniem). To artefakt testu (poprawka: tester ma czekać na końcowe potwierdzenie), nie dowód błędu asystenta, ale też nie dowód, że jest bezbłędnie. Zaliczone łącznie 15/20.
- Przerywanie: asystent był przerywany 1–5 razy na rozmowę i za każdym razem przejmował nową wersję (np. czwartek 16:30 zamiast 10:00). W kilku rozmowach po przerwaniu urywał wypowiedź i bez potrzeby powtarzał pytania.
- Naturalność głosu (ocena 1–5 przez ludzi): NIE oceniona, tego nie da się zrobić z API. Nagrania są w Vapi (call logs, Dashboard) i trzeba je odsłuchać. Moja uwaga z transkryptów: B (Azure) czyta numery „5 0 0 1 1" cyfra po cyfrze, co brzmi mechanicznie.
- Zadanie w kalendarzu: nie testowane (brak kalendarza w tym teście, asystent tylko potwierdza słownie).

**Koszty:** cennik Vapi to $0,05/min hosting + STT + LLM + TTS. Z faktycznych rozmów (target): ok. $0,068–0,077/min bez telefonii (przykład 50 s: Vapi $0,042, STT $0,011, TTS $0,006, LLM $0,003). Telefonia (Twilio/Telnyx) dojdzie $0,006–0,014/min, więc realnie ok. $0,08–0,09/min, czyli poniżej widełek z tabeli ($0,10–0,14). Do sprawdzenia przy dłuższych rozmowach (prompt rośnie z historią). Wydane w teście: $3,23 za 40 połączeń (20 targetów + 20 testerów), 44 min łącznie; ElevenLabs ok. 6–7 tys. z 10 tys. znaków free. Koszt samej oceny sędziego nie jest wliczony w call cost. Salda Vapi API nie pokazuje (sprawdzić w Dashboard, Billing); przy $5 trialu zostało ok. $1,5, nie robić kolejnej serii bez dokładenia.

**Rozmowa z przeglądarki (zrobi Nikodem):** `scripts/vapi/webcall.html` (Vapi Web SDK, lista 3 asystentów A/B/C). Vapi nie wydaje klucza publicznego przez API, tylko w Dashboard: dashboard.vapi.ai, API Keys, Public Keys, Add Key (bez ograniczeń origin albo `http://localhost:8000`). Potem: `cd scripts/vapi && python3 -m http.server 8000`, otworzyć `http://localhost:8000/webcall.html` (mikrofon wymaga localhost/https), wkleić klucz PUBLICZNY, wybrać głos, „Zadzwoń". Alternatywa bez kodu: Dashboard, Assistants, wybrany asystent, „Talk to assistant". Odsłuchać po 1–2 rozmowy na głos, ocenić naturalność, przerywanie i odmianę.

**Czego nie wiadomo po tym teście:** realna jakość polskiego głosu dla człowieka, opóźnienie przez prawdziwą telefonię, DPA i region UE (to zwykłe API poszło na api.vapi.ai, nie na EU), kalendarz, 10 powtórzeń z planu (zrobione 2 na A i B, 1 na C przez budżet).
