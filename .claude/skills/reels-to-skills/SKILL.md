---
name: reels-to-skills
description: Przegląda zapisane rolki z Instagrama (opis, transkrypcja, klatki) i robi raport, co z nich nadaje się na skill albo poprawkę w agencji. Użyj przy prośbach typu „przejrzyj moje zapisane rolki", „kolekcja na Instagramie", „co z tych rolek warto wziąć", „zamień rolkę w skill", oraz gdy użytkownik wrzuca eksport z Instagrama (saved_collections.json) albo listę linków do rolek.
---

# Rolki → skille

Cel: z zapisanych rolek wyciągnąć to, co da się zamienić w skill, komendę, szablon albo
poprawkę w istniejącym pliku agencji. Większość rolek to motywacja albo reklama i odpada.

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
  pokazówka, czy da się to naprawdę zbudować i sprzedać u nas? Sprawdź:
  - **co jest na ekranie:** nagranie prawdziwego narzędzia (edytor, kod, działający
    workflow) czy animowana makieta / grafika? Makieta nie dyskwalifikuje, ale niczego nie dowodzi.
  - **czy każdy klocek ma nazwę:** jeśli umiesz wskazać narzędzie/API do każdego kroku, da się
    to zbudować. Kroki typu „AI to ogarnia” bez mechanizmu = magia, zaznacz je.
  - **liczby bez dowodu** („sprzedaliśmy za 2000 $”, „+40% rezerwacji”) to reklama, nie argument.
  - **CTA** („DM us”, kurs, „link w bio”) — rolka jest reklamą twórcy; treść i tak może być dobra.
  - **w Polsce:** koszt (SMS, API, abonamenty), RODO i zgody marketingowe, czy mała firma to obsłuży.
  - **„skomentuj X, wyślę link”:** jeśli użytkownik wklei odpowiedź z DM, to dodatkowe źródło
    (zwykle link do repo + sprzedaż kursu). Nazwę narzędzia sprawdź w sieci (repo, wymagania,
    system: Mac/Windows) zamiast klikać w linki-przekierowania twórcy.
  - **czy działa u nas:** użytkownik pracuje na Windowsie z RTX 3060 — narzędzie tylko na
    macOS/iOS to dziś KIT dla nas, nawet jeśli samo w sobie jest dobre.
  - **co już mamy** w repo (skille, `templates/automations/`, RSaaS) — część rolki bywa gotowa.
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

## Kandydaci na skille (najlepsze na górze)
### 1. <nazwa robocza skilla>
- źródło: <link>, <autor>
- werdykt: HIT / ŚRODEK / KIT — jedno zdanie (pokazówka czy realne)
- co robi: ...
- gdzie u nas: nowy skill / dopisać do `.claude/skills/<x>` / komenda / szablon
- szkic: 3–6 punktów, co skill miałby zawierać
- pewność: wysoka/średnia (czy treść rolki wystarcza, czy trzeba doczytać źródło)

## Warte uwagi, ale nie na skill
- <link> — jedno zdanie

## Odrzucone
<liczba> rolek, jedna linia na rolkę: id — powód
```

Podobne rolki łącz w jednego kandydata. Odnoś się do tego, co agencja już ma
(skille z `CLAUDE.md`) — „mamy to w `web-design`” to też wynik.

Na końcu nie twórz skilli sam — pokaż listę kandydatów i zapytaj, które robimy.
Nowy skill piszesz ze skillem `skill-creator`.
