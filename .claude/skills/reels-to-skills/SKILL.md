---
name: reels-to-skills
description: Przegląda zapisane rolki z Instagrama (opis, transkrypcja, klatki) i ocenia, czy to, co pokazują, naprawdę działa albo ma szansę działać, i co z tego da się wziąć dla siebie. Użyj przy prośbach typu „przejrzyj moje zapisane rolki", „kolekcja na Instagramie", „co z tych rolek warto wziąć", „zamień rolkę w skill", oraz gdy użytkownik wrzuca eksport z Instagrama (saved_collections.json) albo listę linków do rolek.
---

# Rolki → skille

Cel: ocenić, czy to, co pokazuje rolka, **naprawdę działa albo ma szansę działać** — niezależnie
od tematu i od tego, czy pasuje do agencji. Rolki dotyczą dowolnych rzeczy (narzędzia AI, sprzęt,
workflow, biznes), a użytkownik chce wiedzieć: prawda czy pokazówka, i jak to odpalić samemu.
Przydatność dla agencji to tylko dodatkowa uwaga, nie kryterium oceny. Większość rolek to
motywacja albo reklama i odpada.

Zasada kosztów: cała mechanika dzieje się lokalnie w `scripts/reels.py` (yt-dlp, whisper
na GPU, ffmpeg, OCR). Ty czytasz tylko gotowe pakiety. Nie oglądasz wideo przez
przeglądarkę i nie robisz zrzutów ekranu Instagrama.

## Pliki

- `reels/secrets/cookies.txt` — ciasteczka Instagrama (Netscape). Sekret, nigdy do repo, nie czytaj go.
- `reels/linki.txt` albo eksport `saved_collections.json` — wejście.
- `reels/_work/<id>/digest.md` — opis + transkrypcja + OCR (tekst, tani).
- `reels/_work/<id>/sheet.jpg` — siatka do 6 kluczowych klatek, ponumerowanych (obraz, drogi).
- `reels/_work/index.json` — status każdej rolki (`ready`, `reviewed`, `error`).
- `reels/raporty/RRRR-MM-DD-<kolekcja>.md` — Twój raport (to jedyne, co idzie do repo).

## Krok 1 — przygotowanie (lokalnie, zero tokenów)

```
python scripts/reels.py collections --export <ścieżka>/saved_collections.json
python scripts/reels.py prepare --export <ścieżka> --collection "<nazwa>" --limit 30
```

Uruchamiaj `prepare` w tle (`run_in_background`) i nie czytaj jego wyjścia w trakcie.
Partie po maks. 30–50 rolek, przerwy między rolkami są w skrypcie. Jeśli skrypt przerwie
z komunikatem o logowaniu/limicie — zatrzymaj się i powiedz użytkownikowi (nowe cookies
albo odczekać), nie ponawiaj w pętli.

## Krok 2 — przesiew, tylko tekst

Czytaj `digest.md` partiami po ~10 (jednym wywołaniem `cat` kilku plików). Dla każdej rolki:

- **wartość**: `TAK` / `MOŻE` / `NIE`
- jednym zdaniem, czego konkretnie uczy (technika, prompt, workflow, narzędzie, liczba)
- `obraz?` — czy klatki mogą wnieść coś, czego nie ma w tekście (pokazany ekran, kod,
  ustawienia, układ strony, diagram). Mówiąca głowa = nie.

- **werdykt: HIT / ŚRODEK / KIT** — obowiązkowy przy każdej rolce. Pytanie brzmi: czy to
  działa / ma szansę działać, czy to pokazówka? (Nie: „czy pasuje do agencji”.) Sprawdź:
  - **co jest na ekranie:** nagranie prawdziwego narzędzia (edytor, kod, działający
    workflow) czy animowana makieta / grafika? Makieta nie dyskwalifikuje, ale niczego nie dowodzi.
  - **czy każdy klocek ma nazwę:** jeśli umiesz wskazać narzędzie/API do każdego kroku, da się
    to zbudować. Kroki typu „AI to ogarnia” bez mechanizmu = magia, zaznacz je.
  - **liczby bez dowodu** („sprzedaliśmy za 2000 $”, „+40% rezerwacji”) to reklama, nie argument.
  - **CTA** („DM us”, kurs, „link w bio”) — rolka jest reklamą twórcy; treść i tak może być dobra.
  - **koszt i wymagania:** płatne API/abonamenty, klucze, sprzęt — czy zwykła osoba to odpali.
    Przy rzeczach dla firm w Polsce dodatkowo RODO i zgody marketingowe.
  - **„skomentuj X, wyślę link”:** jeśli użytkownik wklei odpowiedź z DM, to dodatkowe źródło
    (zwykle link do repo + sprzedaż kursu). Nazwę narzędzia sprawdź w sieci (repo, wymagania,
    system: Mac/Windows) zamiast klikać w linki-przekierowania twórcy.
  - **czy odpalimy to sami:** sprawdź system i sprzęt (`uname`), wymagania narzędzia
    (macOS/Windows/GPU). Ograniczenie platformy obniża ocenę „u nas”, ale nie zmienia oceny,
    czy rzecz w ogóle działa — zapisz oba.
  - **gdy niepewne, sprawdź źródło:** repo z rolki (gwiazdki, data ostatniego commita, issues,
    README — czy robi to, co obiecuje rolka). Przy kilku rolkach zleć to `researcher`owi w tle.
  - **przydatność dla agencji** (skille, `templates/automations/`, RSaaS) — tylko dopisek, jeśli jest.
  Werdykt to jedno zdanie + lista: co realne, co przesadzone, czego brakuje.

`NIE` dostaje rolka bez konkretu: ogólniki, „5 tipów” bez treści, reklama kursu, sama motywacja.
Nie zmyślaj treści, której nie ma w digest — jeśli transkrypcja jest pusta i OCR też, napisz to.

## Krok 3 — obraz tylko dla wybranych

`sheet.jpg` otwierasz (Read) wyłącznie dla rolek `TAK`/`MOŻE` z `obraz? = tak`
— albo gdy werdykt zależy od tego, czy na ekranie jest prawdziwe narzędzie, czy makieta.
OCR w digest jest już odczytanym tekstem z tych klatek — siatka jest od tego, czego OCR
nie oddaje (układ, kolejność kroków, UI). Gdy w siatce jest drobny tekst nieczytelny,
a jest kluczowy, możesz otworzyć pojedynczą klatkę z `frames/` — numer klatki = numer na siatce
w kolejności plików. Potem `python scripts/reels.py mark-reviewed <id> ...`.

## Krok 4 — raport

`reels/raporty/RRRR-MM-DD-<kolekcja>.md`:

```
# Rolki: <kolekcja> (<data>, N przejrzanych)

## Działa / ma szansę działać (najlepsze na górze)
### 1. <co to jest>
- źródło: <link>, <autor>
- werdykt: HIT / ŚRODEK / KIT — jedno zdanie (działa czy pokazówka)
- co realne / co przesadzone / czego brakuje
- jak odpalić samemu: narzędzie, wymagania, koszt, kroki (2–5 punktów)
- u nas: czy pójdzie na naszym sprzęcie; ewentualnie dopisek, czy przyda się agencji
- pewność: wysoka/średnia (czy treść rolki wystarcza, czy trzeba doczytać źródło)

## Odrzucone
<liczba> rolek, jedna linia na rolkę: id — powód
```

Podobne rolki łącz w jeden wpis. Jeśli coś już mamy w repo, napisz to — to też wynik.

Na końcu nie instaluj ani nie buduj niczego sam — pokaż listę i zapytaj, co odpalamy.
Jeśli z rolki ma powstać skill, piszesz go ze skillem `skill-creator`.
