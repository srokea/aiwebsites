# TODO

Stan na 14.11.2026. Szczegóły i dokładne kroki: `docs/KROK-PO-KROKU.md`.

## Do zrobienia przez Sylwestra (wymaga jego kont)

- [ ] **Założyć konto w Uptime Kumie** (`http://ADRES_SERWERA:3001`), dodać domeny klientów i powiadomienia.
- [ ] **Odnowić token GitHuba przed 12.12.2026** (`github.com/settings/tokens`, zakresy `repo` i `workflow`).
- [ ] **Uzupełnić link do opinii Google na karcie `001`** w panelu `/reviews.html` (przycisk zwraca „Brak linku").
- [ ] **Usunąć ręczny rekord DNS `www.psisalonpudelek.pl`** w panelu Cloudflare (adres z `www` zwraca błąd 522). Potem napisać Claude'owi `dodaj www Pudelkowi`: dopisze trasę `www` w `wrangler.jsonc` i wdroży. Samo usunięcie rekordu nie wystarczy.

## Do przekazania Nikodemowi

- [ ] Po `git pull` odtworzyć swój plik: `cp .claude/settings.local.example.json .claude/settings.local.json`.
- [ ] Przy następnym wdrożeniu Colibry licznik opinii wejdzie sam (jest już w kodzie).
- [ ] Alticcio: w Google 164 opinie, na stronie 105. Licznik gotowy, wystarczy oznaczyć liczbę atrybutem `data-opinie`.
- [ ] Aktualizacja webappa na serwerze tylko przez `sudo bash redeploy.sh`.

## Do zrobienia z Claude'em (wystarczy napisać)

- [ ] Skill do zdjęć (zmniejszanie, kadrowanie, WebP): `zrób skill do zdjęć`
- [ ] Test całego procesu na prawdziwym kliencie: `/new-client <nisza> <nazwa>`, potem budowa i `/ship`
- [ ] Wdrożenie strony Kotas (licznik opinii jest już w kodzie)
- [ ] Ustalić stan stron spoza codziennej kontroli. Kontrola widzi tylko 7 domen z plików `wrangler.jsonc`. Poza nią są: Kotas, Suszka, Szkatulski (mają `wrangler.toml` bez własnej domeny), Colibra, Alticcio i Filiżanka (bez konfiguracji wdrożenia).
- [ ] RSaaS ma własną listę: `rsaas/TODO.md`. Pierwszy punkt to rezerwacje telefoniczne w panelu. Alticcio czeka na listę stolików i domenę od klienta.
- [ ] Puste linki na stronach Filiżanki i Szkatulskiego (potrzebne adresy od klientów)

## Okulary Meta + Claude (Nikodem, raport: `docs/META-GLASSES.md`)

- [x] Konto w Wearables Developer Center + weryfikacja tożsamości (4.12.2026)
- [ ] Dokończyć instalację aplikacji Meta AI na telefonie i zalogować się (np. przez Facebooka)
- [ ] Sprawdzić mail konta Meta (Centrum kont → Dane osobowe → Dane kontaktowe) i połączyć go w Developer Center: Team → Members → „Połącz konto…” → Get link → otworzyć na telefonie
- [ ] W Meta AI: Settings → App Info → 5× w numer wersji → czy jest Developer Mode (bez okularów może się nie pojawić)
- [ ] Z Claude'em: sprawdzić w dokumentacji, czy Web Apps na Display mają dostęp do kamery i przycisku (`sprawdź Web Apps Meta Display`)
- [ ] Zapisać się na pokaz Meta Ray-Ban Display w DE (meta.com/de); na pokazie: czy ekran jest ostry bez okularów, zapytać o działanie w PL i gwarancję
- [ ] Jeśli ekran nieostry: soczewka kontaktowa na prawe oko (optometrysta) albo plan B — Ray-Ban Meta Gen 3 z PL
- [ ] Po zakupie: z Claude'em aplikacja „klik → zdjęcie → tryb → odpowiedź” (moduł Jarvisa, `docs/POMYSLY.md`)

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
