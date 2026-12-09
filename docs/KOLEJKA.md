# Kolejka zadań dla Claude'a

Lista do „spalenia” wolnego limitu subskrypcji (ręcznie: „rób kolejkę”, docelowo Jarvis — `docs/JARVIS.md`).
Kolejność = priorytet. Przy każdym: szacunek limitu okna 5-godzinnego. Po zrobieniu: przenieś do „Zrobione” z datą.

## Może zrobić sam (zasady z CLAUDE.md: agenci, commit i push skończonych zmian)

1. **[w toku 9.12, builder]** **RSaaS: plan sali z góry w panelu** (stoliki z pozycją i kształtem, kolory stanu, przeciąganie w trybie edycji) — ~15%. Na sali demo; prawdziwa sala po szkicu od klienta. Opis: `rsaas/TODO.md` „Plan sali”.
2. **RSaaS: godziny na stronie z bazy** (tabela + JSON-LD Alticcio z `opening_hours`) — ~5%. Po wdrożeniu 0007.
3. **RSaaS/Alticcio: supabase-js lokalnie zamiast jsDelivr** (jak DSaaS 9.12) + dopisek w `privacy.html` — ~4%.
4. ~~**`scripts/screenshot.mjs`: strony z `build.sh`**~~ — zrobione 9.12: sam uruchamia `build.sh` i robi zrzut `dist/` (`--no-build` wyłącza).
5. ~~**Perfect Smile `privacy.html`:** usunąć wzmiankę o Tailwind CDN~~ — zrobione 9.12 w repo (378a24e); na żywo po zgodzie na deploy (Pages bez gita).
6. **RSaaS panel: wiersze stolików na 360 px** (ciasne przy przyciskach) — ~2%.
7. ~~**Research:** Web Apps na Meta Display; last30days vs Agent Reach~~ — zrobione 9.12, wnioski w `TODO.md` (okulary) i `docs/POMYSLY.md`.

## Czeka na użytkownika (Claude przygotowuje, nie wykonuje)

- **RSaaS: migracje w SQL Editor** po kolei `0006_fixes.sql`, `0007_settings.sql` (+ `0008_push.sql`, gdy gotowa) i testy z `rsaas/supabase/tests/`; potem Claude pushuje panel (Alticcio publikuje się z gita sam). Kroki: `rsaas/TODO.md`.
- **DSaaS: wdrożenie Perfect Smile** — lista w `dsaas/TODO.md` pkt 1 i „Z review 9.12.2026”.
- **Testerzy AI (pilotaż):** `claude setup-token` w terminalu (logowanie w przeglądarce, 2 min), potem Claude robi resztę. Opis: `docs/POMYSLY.md`.
- **Szkatulski:** worker (D1, R2), domena, potem publikacja — `TODO.md`.
- **Colibra:** gdzie stoi i jaka domena → wtedy robots/sitemap.

## Zrobione

- 9.12.2026: skill `zdjecia`, RSaaS 0006 i 0007 (Ustawienia + role), DSaaS test lokalny + review + 10 poprawek, Pudelek og:image (wdrożone), Szkatulski JSON-LD, check-sites ze stronami Pages, TODO/LEKCJE uporządkowane.
