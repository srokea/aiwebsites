# Pizzeria Tina: od wersji pokazowej do prawdziwej

Dziś `DEMO = true` w `js/config.js`: rezerwacje i zamówienia działają tylko w przeglądarce, nic nigdzie nie trafia.
Ogólny opis: `rsaas/README.md`, lista przed włączeniem zamówień: `rsaas/TODO.md`.

## 1. Odpowiedzi od właścicieli
- [ ] Cennik. Na stronie są ceny pizz z PDF (19.09.2026), bo na obecnej stronie są literówki. Różnice: tabela w `menu.md`.
- [ ] Które dania można zamówić na wynos. Założenie: wszystko poza deserami (`"dine": true` w menu).
- [ ] Czy dodatki z „Fantazji” można dokładać do każdej pizzy. Założenie: nie, do innych tylko sosy.
- [ ] Dowóz: strefa, najmniejsza kwota, koszt, czas. Karta u kierowcy: tak czy nie.
- [ ] Czas przygotowania zamówienia na odbiór.
- [ ] Godziny otwarcia i święta.
- [ ] Stoliki (numer, liczba miejsc), największa grupa online, zasady rezerwacji.
- [ ] E-mail na zamówienia i kto go pilnuje.
- [ ] Pełna nazwa spółki, NIP i e-mail do `regulamin.html` i `privacy.html` (kreskowane podkreślenie). Oba teksty to szkice, ma je sprawdzić prawnik.
- [ ] Alergeny w daniach.
- [ ] Cytaty opinii: odszukać w Google albo wymienić na nowsze.
- [ ] Domena, link do wystawienia opinii, Facebook.

## 2. Baza i serwer (każdy krok na produkcji dopiero po zgodzie)
- [ ] Panel obsługi: widok zamówień (przyjmij / odrzuć / gotowe, wstrzymanie, „dziś nie ma”) i wygląd po poprawkach
- [ ] Kopia bazy, potem migracja `0012_orders.sql` i testy SQL
- [ ] Restauracja `pizzeria-tina` z `rsaas/supabase/new_restaurant.sql`, menu z `js/menu.json`
- [ ] Test izolacji dwóch restauracji (`rsaas/TODO.md`)
- [ ] Cloudflare Pages: root = ten folder, build `sh build.sh`, output `dist`, watch paths ten folder i `rsaas/*`, zmienne z README
- [ ] Licznik opinii: skrypt i wpis w `workers/opinie-licznik/` (atrybuty `data-opinie` już są w `index.html`)
- [ ] Turnstile: prawdziwy klucz w `js/config.js`

## 3. Włączenie
- [ ] Usunąć tymczasowy `podglad/` (folder, wpis w `build.sh`, `_headers`: `/zamowienie/*` z powrotem na `'none'`)
- [ ] `DEMO = false`, usunąć `noindex` z `index.html`, dodać canonical, `og:url`, pełny adres `og:image` i `sitemap.xml`
- [ ] Zamówienie i rezerwacja testowa od początku do końca na telefonie

## Zmiana menu
Popraw `narzedzia/menu.mjs`, uruchom `node narzedzia/menu.mjs`, a potem `sh build.sh`. Gdy strona działa już na bazie, zmień menu także w `order_settings`.
