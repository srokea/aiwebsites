---
name: rece-jarvisa
description: >-
  Ręce Jarvisa: osobny agent, który na PC z Windows sam otwiera strony we własnej przeglądarce, czyta je i klika jak człowiek. Użyj, gdy zwykłe pobranie strony nie działa, gdy coś da się sprawdzić tylko w przeglądarce, oraz przy prośbach typu „zrób to rękami Jarvisa”, „wejdź tam i sprawdź”, „kliknij to za mnie”. Nie do baz danych (Supabase ma własny program) ani do testów naszych stron (scripts/screenshot.mjs, chrome-devtools).
---

# Ręce Jarvisa

Kod jest w prywatnym repo użytkownika: `~/Documents/Prywatne-Jarvis/jarvis/` (`rece.py`, strażnik `rece_straz.py`). Tylko go uruchamiasz. **Nie kopiuj go tutaj**: to repo jest publiczne. Działa tylko na PC z Windows.

## Uruchomienie

```bash
cd ~/Documents/Prywatne-Jarvis/jarvis
py -3.11 rece.py "zadanie" --limit 10 --timeout 95 --json
py -3.11 rece.py --stop     # natychmiastowe przerwanie; to samo robi mysz w rogu ekranu
```

- Zadanie pisz tak, żeby dało się je zrozumieć bez tej rozmowy: pełny adres, co odczytać, czego nie klikać.
- Domyślnie 40 kroków i 5 minut. Do samego odczytu wystarcza 8–10 kroków.
- Naraz działa jedno zadanie. Na ekranie użytkownika otwiera się okno przeglądarki.
- Wynik to `STATUS` (`OK`, `NIE_UDALO_SIE`, `CZEKA_NA_ZGODE`, `PRZERWANO`, `LIMIT`, `BLAD`) i `WYNIK`. Ważne rzeczy potwierdź w polu `kroki`, bo tam jest to, co naprawdę odczytano.

## Czego ręce nie zrobią

- Logowanie, hasła, banki, płatności, urzędy i konta społecznościowe są zablokowane. Do serwisu loguje się użytkownik, sam.
- Wysłanie, zakup, publikacja, usunięcie: ręce stają ze statusem `CZEKA_NA_ZGODE`. Pytasz użytkownika, nie szukasz obejścia.
- CAPTCHA: stop, bierzesz inne źródło.
- Nie wkleją wielu linii tekstu na publicznej stronie, bo nowa linia działa jak Enter.
- Strażnika nie zmieniasz i nie omijasz bez zgody użytkownika.
