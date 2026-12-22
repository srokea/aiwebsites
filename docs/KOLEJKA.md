# Kolejka zadań dla Claude'a

Lista do „spalenia” wolnego limitu subskrypcji (ręcznie: „rób kolejkę”, docelowo Jarvis, plan w folderze Prywatne-Jarvis poza repo).
Kolejność = priorytet. Przy każdym: szacunek limitu okna 5-godzinnego. Po zrobieniu: przenieś do „Zrobione” z datą.

## Może zrobić sam (zasady z CLAUDE.md: agenci, commit i push skończonych zmian)

1. ~~**RSaaS: plan sali z góry w panelu**~~ — zrobione 9.12 (widok „Sala”, edycja układu, wybór stolika przy gościu z ulicy, migracja `0009_floor_plan.sql`). Czeka w drzewie roboczym razem z 0007/0008 na migracje; prawdziwy układ po szkicu sali od klienta.
2. ~~**RSaaS: godziny na stronie z bazy**~~ — zrobione 10.12 (commit `7d99aa1`: tabela, JSON-LD i „Otwarte teraz” z `get_public_config`, HTML jako zapas). Skreślone 20.12.
3. ~~**RSaaS/Alticcio: supabase-js lokalnie zamiast jsDelivr**~~ — zrobione 9.12 (`rsaas/client/vendor/`, build.sh, privacy w 4 językach); czeka w drzewie roboczym razem z panelem na migracje.
4. ~~**`scripts/screenshot.mjs`: strony z `build.sh`**~~ — zrobione 9.12: sam uruchamia `build.sh` i robi zrzut `dist/` (`--no-build` wyłącza).
5. ~~**Perfect Smile `privacy.html`:** usunąć wzmiankę o Tailwind CDN~~ — zrobione 9.12 w repo (378a24e); na żywo po zgodzie na deploy (Pages bez gita).
6. ~~**RSaaS panel: wiersze stolików na 360 px**~~ — zrobione 9.12 (nazwa nad przyciskami, 44 px), czeka razem z planem sali.
8. ~~**RSaaS panel: zakładki na 360 px**~~ — zrobione 9.12 (siatka 3 × 2 poniżej 480 px), czeka razem z panelem.
7. ~~**Research:** Web Apps na Meta Display; last30days vs Agent Reach~~ — zrobione 9.12, wnioski w `TODO.md` (okulary) i `docs/POMYSLY.md`.

## Czeka na użytkownika (Claude przygotowuje, nie wykonuje)

- **DSaaS: wdrożenie Perfect Smile** — lista w `dsaas/TODO.md` pkt 1 i „Z review 9.12.2026”.
- **Szkatulski:** wstrzymane, spór z klientem (10.12).

## Zrobione

- 10.12.2026: Colibra wdrożona (bez noindex, robots/sitemap, www), maile demo Perfect Smile przez Resend, repo testery-ai; migracje RSaaS 0006–0009 przez API Supabase + VAPID w Cloudflare + push panelu (powiadomienia potwierdzone na telefonie), godziny Alticcio z bazy, poprawka „null” w pasku powiadomień, DSaaS 0002 + test na produkcji, Perfect Smile wdrożony (privacy bez Tailwind CDN, poprawki 9.12), Colibra SEO w repo.

- 9.12.2026: skill `zdjecia`, RSaaS 0006 i 0007 (Ustawienia + role), DSaaS test lokalny + review + 10 poprawek, Pudelek og:image (wdrożone), Szkatulski JSON-LD, check-sites ze stronami Pages, TODO/LEKCJE uporządkowane.
