---
description: Zbiera i sprawdza wszystkie firmy z branży i okolicy, daje plik do wgrania w Cold Call
argument-hint: <branża> <miasto, miasto, …>
disable-model-invocation: true
---

Zbierz leady: $ARGUMENTS

Pierwsze słowo to branża (gotowe zestawy haseł są w `BRANZE` w `scripts/leady.mjs`; inna też zadziała,
ale dodaj wtedy `--slowa "hasło, hasło"`), reszta to miejscowości. Gdy użytkownik mówi „okolice X”,
sam wypisz miejscowości w promieniu ok. 20 km i podaj je wszystkie.

1. **Zbierz** (w tle, ok. 1–2 min na miejscowość):
   `node scripts/leady.mjs zbierz "<branża>" --miasta "<miasto, miasto>"`
   Skrypt wypisuje folder z wynikami, używaj go dalej.
2. **Sprawdź profile** (w tle, ok. 7 s na firmę): `node scripts/leady.mjs profile <folder>`
3. **Wypisz niejasne:** `node scripts/leady.mjs pytania <folder>`
4. **Agenci:** na każdą paczkę `pytania-N.json` jeden agent `lead-sprawdzacz` w tle, najwyżej 3 naraz.
   W poleceniu podaj pełną ścieżkę folderu i numer paczki. Przy więcej niż 5 paczkach najpierw powiedz
   użytkownikowi, ile ich jest: to zjada limit. Bez agentów też wyjdzie dobry plik, tylko z większą
   liczbą szarych kółek.
5. **Złóż wynik:** `node scripts/leady.mjs gotowe <folder>`
6. Podaj: ile leadów, rozkład ocen i znaczków, 3–5 najlepszych z powodem, ścieżkę do `import.csv`
   i gdzie go wgrać (Cold Call → nisza → Ustawienia → „Dołóż leady z pliku CSV”; nowa nisza → plik przy
   zakładaniu). Aplikacja sama pomija firmy, które już w niej są.

Kroki 1 i 2 po przerwaniu uruchom jeszcze raz, zaczną od miejsca, w którym stanęły. Jeden scrap naraz.
Wyników nie przenoś poza `leads/robocze/` i nie commituj: repo jest publiczne.
