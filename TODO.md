# TODO

Stan na 9.12.2026 (punkty Sylwestra nie były sprawdzane od 14.11). Szczegóły i dokładne kroki: `docs/KROK-PO-KROKU.md`.

## Do zrobienia przez Sylwestra (wymaga jego kont)

- [ ] **Założyć konto w Uptime Kumie** (`http://ADRES_SERWERA:3001`), dodać domeny klientów i powiadomienia.
- [ ] **PILNE: odnowić token GitHuba przed 12.12.2026** (`github.com/settings/tokens`, zakresy `repo` i `workflow`).
- [ ] **Uzupełnić link do opinii Google na karcie `001`** w panelu `/reviews.html` (przycisk zwraca „Brak linku").
- [ ] **Usunąć ręczny rekord DNS `www.psisalonpudelek.pl`** w panelu Cloudflare (adres z `www` zwraca błąd 522). Potem napisać Claude'owi `dodaj www Pudelkowi`: dopisze trasę `www` w `wrangler.jsonc` i wdroży. Samo usunięcie rekordu nie wystarczy.

## Do przekazania Nikodemowi

- [ ] Po `git pull` odtworzyć swój plik: `cp .claude/settings.local.example.json .claude/settings.local.json`.
- [ ] Przy następnym wdrożeniu Colibry licznik opinii wejdzie sam (jest już w kodzie).
- [ ] Alticcio: w Google 164 opinie, na stronie 105. Licznik gotowy, wystarczy oznaczyć liczbę atrybutem `data-opinie`.
- [ ] Aktualizacja webappa na serwerze tylko przez `sudo bash redeploy.sh`.

## Do zrobienia z Claude'em (wystarczy napisać)

- [x] Skill do zdjęć: `zdjecia` + `scripts/zdjecia.mjs` (9.12)
- [ ] Test całego procesu na prawdziwym kliencie: `/new-client <nisza> <nazwa>`, potem budowa i `/ship`
- [ ] Wdrożenie strony Kotas (licznik opinii jest już w kodzie)
- [x] Stan stron spoza codziennej kontroli (sprawdzone 9.12):
  - **Kotas, Suszka:** działają na `kotas.pages.dev` / `suszka.pages.dev`, zgodne z repo. Do kontroli wejdą po podpięciu domeny klientki.
  - **Szkatulski:** `szkatulski.pages.dev` działa, ale to wersja sprzed 2 miesięcy; w repo jest nowsza (pokaz zdjęć w hero, worker z niewypełnionym `database_id` i `R2_PUBLIC_URL`). Canonical wskazuje `szkatulskiphotography.pl`, a ta domena nie ma DNS. Przed publikacją: worker, domena, potem `pages deploy`.
  - **Colibra:** brak konfiguracji wdrożenia i domeny, nie wiadomo, gdzie stoi. Ustalić z Sylwestrem.
  - **Alticcio:** `alticcio.pages.dev` (noindex), `alticcio.pl` wskazuje na OVH i nie odpowiada — czeka na klienta (RSaaS).
  - **Filiżanka:** brak briefu, konfiguracji i domeny.
  - **Perfect Smile:** `perfect-smile.pages.dev`, poza kontrolą do czasu domeny.
  - `scripts/check-sites.mjs` czyta tylko `wrangler.jsonc` z `routes`; strony na Pages i z `wrangler.toml` pomija.
- [ ] RSaaS ma własną listę: `rsaas/TODO.md`. Pierwszy punkt to rezerwacje telefoniczne w panelu. Alticcio czeka na listę stolików i domenę od klienta.
- [ ] Puste linki na stronach Filiżanki i Szkatulskiego (potrzebne adresy od klientów)

## Okulary Meta + Claude (Nikodem, raport: `docs/META-GLASSES.md`)

- [x] Konto w Wearables Developer Center + weryfikacja tożsamości (4.12.2026)
- [ ] Dokończyć instalację aplikacji Meta AI na telefonie i zalogować się (np. przez Facebooka)
- [ ] Sprawdzić mail konta Meta (Centrum kont → Dane osobowe → Dane kontaktowe) i połączyć go w Developer Center: Team → Members → „Połącz konto…” → Get link → otworzyć na telefonie
- [ ] W Meta AI: Settings → App Info → 5× w numer wersji → czy jest Developer Mode (bez okularów może się nie pojawić)
- [x] Sprawdzone 9.12.2026: Web Apps na Display to zwykły HTML/JS (sterowanie Neural Bandem i fokusem), ale **bez kamery i bez przycisku**. Kamerę i mikrofon daje tylko Device Access Toolkit (natywna aplikacja iOS/Android, rollout od 30.09.2026, tylko w „obsługiwanych krajach”, Polski na liście nie widać). Sklepu z Web Apps jeszcze nie ma, instalacja przez Developer Mode i URL. Wniosek: „klik → zdjęcie → odpowiedź” = natywna aplikacja z toolkitem; w Developer Center sprawdzić, czy konto z PL dostaje toolkit. Źródła: developers.meta.com/wearables/faq
- [ ] Zapisać się na pokaz Meta Ray-Ban Display w DE (meta.com/de); na pokazie: czy ekran jest ostry bez okularów, zapytać o działanie w PL i gwarancję
- [ ] Jeśli ekran nieostry: soczewka kontaktowa na prawe oko (optometrysta) albo plan B — Ray-Ban Meta Gen 3 z PL
- [ ] Po zakupie: z Claude'em aplikacja „klik → zdjęcie → tryb → odpowiedź” (moduł Jarvisa, `docs/POMYSLY.md`)

## Zrobione 9.12.2026

- Dziennik projektowy stron (`design/dziennik/`, komenda `/design-lekcje`), pierwszy przegląd 20 stron-wzorów w `LEKCJE.md`, 4 zasady w `web-design` i `DESIGN.md` poprawione według praktyki.
- Webapp: licznik limitu ulgi dla młodych w zakładce Kasa.
- `replica-backend`: lista dziur w płatnym planie (paywall).

## Decyzje odłożone

- Hasło do serwera: zostaje bez zmian, mimo że było wklejone w rozmowie z Claude'em. Decyzja Sylwestra z 14.11.2026.
- Historia gita zawiera starą bazę webappa (repo jest publiczne). Sylwester zdecydował: zostaje jak jest.
- Psia Łapka: zostają liczby wpisane na sztywno, bez licznika.
- Glasomus: bez zmian. Codzienna kontrola zgłasza u niego brak danych strukturalnych i to ostrzeżenie świadomie pomijamy.
- Agent Reach i Umami: nie instalujemy. Opis w `docs/POMYSLY.md`.

## Zrobione 14.11.2026

- Dane strukturalne na żywo: Granda (strona główna i trzy podstrony salonów) oraz Pudelek. U Pudelka także sobota 10:00-14:00.
- Klucz Google ograniczony do „Places API (New)", budżet z alertem ustawiony (Sylwester).
- Licznik opinii odświeża się co trzy dni zamiast codziennie.
- Test klucza po ograniczeniu: ręcznie wywołane odświeżenie przeszło dla 6 z 6 klientów.
- Lokalne fonty zamiast Google: Filiżanka i szablon fotografa (strona i panel).

## Zrobione 12.11.2026

- Repo bazowe: agenci z modelami, skille, komendy, szablony, dokumentacja w `docs/`.
- Zamknięty wyciek `brief.md` na trzech stronach, nagłówki bezpieczeństwa na siedmiu.
- Licznik opinii Google działa na stronach Pudelek, NOVA i Atelier Piękna.
- Liczniki skanów i kliknięć kart opinii (Worker i webapp na serwerze).
- Codzienna kontrola stron w GitHub Actions, Uptime Kuma na serwerze.
- Node 22 i Chrome na Macu, logowanie na serwer kluczem SSH.
