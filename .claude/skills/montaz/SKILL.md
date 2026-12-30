---
name: montaz
description: >-
  Montaż filmów robionych w kodzie: krótkie odcinki dla obsługi restauracji (panel rezerwacji) i rolki na Instagram. Użyj przy prośbach typu „nagraj film o panelu”, „zrób odcinek dla obsługi”, „zrób rolkę”, „zmontuj”, „popraw napisy / muzykę / tempo w filmie”, „zrób film w stylu X”. Zawiera zasady montażu, kolejność pracy, komendy i kontrolę przed oddaniem. Nie do oceniania cudzych rolek (reels-to-skills).
---

# Montaż

Dwa rodzaje filmów. Nie mieszaj ich zasad.

| | **Odcinek dla obsługi** | **Rolka** |
|---|---|---|
| Po co | kelner ma umieć jedną rzecz | restaurator ma się zatrzymać i zapytać |
| Długość | 30–60 s, jedna sytuacja | 20–30 s |
| Format | poziomy 16:9 (panel na tablecie i laptopie) | pionowy 9:16 |
| Styl | `katalog`: białe tło, tekst w kolumnie obok, bez lektora | `rolka` albo styl wybrany z galerii |
| Tempo | czas na przeczytanie i zobaczenie kliknięcia | zmiana na ekranie co 2–3 s |
| Tekst | jedno krótkie zdanie na krok | 2–4 słowa naraz |

## Kolejność pracy

1. **Scenariusz do akceptacji.** Lista kroków: co widać, jaki napis, co klikamy. Pokaż ją w rozmowie i poczekaj na „tak”. Zmiana zdania tutaj nic nie kosztuje, po renderze kosztuje cały film.
2. **Podgląd.** `--podglad` robi po jednym zrzucie na krok. Obejrzyj wszystkie i pokaż użytkownikowi 3–4 klatki, jeśli styl albo scenariusz jest nowy.
3. **Cały film**, potem kontrola (niżej).
4. **Uwagi.** Uwaga słowna („muzyka za ciemna”, „za szybko”) zamienia się w zmianę liczby w stylu, nie w nowy styl. Starej wersji nie nadpisuj, dopóki nowa nie jest zaakceptowana.

Publikacja filmu gdziekolwiek: tylko po zgodzie.

## Zasady

**Treść**
- Zacznij od sytuacji, którą widz zna („Telefon dzwoni.”), nie od nazwy funkcji. Skończ na efekcie: rezerwacja widoczna przy stoliku.
- Mów, co zrobić i co to da. „Kliknij zielony stolik”, nie „System umożliwia wybór stolika”.
- Napis nazywa przyciski dokładnie tak, jak nazywa je panel.
- Prawdziwy panel, zmyśleni goście. Nigdy prawdziwe dane, nawet zamazane.
- Żadnych liczb, opinii ani obietnic, których nie da się pokazać.

**Napisy**
- Napis wchodzi cały naraz, nie słowo po słowie. Bez lektora słowa wchodzące pojedynczo wyglądają jak błąd.
- Jedna myśl na ekranie. Napis nie zasłania miejsca, o którym mówi.
- Montaż ma się odróżniać od panelu: Helvetica Bold, inne tło, jeden kolor akcentu na najważniejszym słowie.
- Zostaje na ekranie co najmniej 1 s + ok. 0,055 s na znak (rolka: 0,8 s + 0,045 s).
- Sprawdź łamanie wierszy: pojedyncze „i”, „w”, „na” nie zostaje na końcu wiersza.

**Obraz**
- Kolejność w każdym kroku: napis → ruch kamery → kursor → kliknięcie. Nigdy wszystko naraz.
- Zbliżenie najwyżej ok. 2×, płynne, na element, o którym mowa. Nie zbliżaj po to, żeby się coś ruszało.
- Ramka pokazuje, gdzie patrzeć, zanim kursor tam dojedzie.
- W rolce tekst trzymaj w x 100–980 i y 270–1590 (kadr 1080×1920): resztę zasłania Instagram. Poniżej y 1150 także przed x 890.

**Dźwięk**
- Muzyka własna, liczona w kodzie: żadnych cudzych utworów. Kroki i kliknięcia trafiają w uderzenie.
- Click przy kliknięciu, whoosh przy ruchu kamery, dzwonek tylko przy sukcesie. Riser wyłącznie w rolce, przed puentą. Efekty cichsze od muzyki albo jej równe.
- Lektora dajemy tylko, gdy użytkownik o niego poprosi. Muzyka jest wtedy ok. 11 LU pod głosem. Film musi być zrozumiały także bez dźwięku.

## Komendy

Silnik: `scripts/film-panelu/` (panel nagrywany klatka po klatce, dane z `mock.js`, bez sieci i bazy).

```bash
bash clients/sklepy/active/alticcio/build.sh                                            # świeży panel do nagrania
node scripts/film-panelu/render.mjs --styl=katalog --scenariusz=telefon --podglad       # zrzuty, ok. pół minuty
node scripts/film-panelu/render.mjs --styl=katalog --scenariusz=telefon                 # film, ok. 1,5 minuty (puszczaj w tle)
```

- Nowy odcinek = nowy plik w `scenariusze/`. Opis pól kroku jest na górze `scenariusze/telefon.mjs`.
- Style w `style/`: `katalog` (obsługa), `kino` (czarny, szybki), `rolka` (pionowy, telefon; ma własne kroki). Jeden plik = wygląd, tempo i muzyka.
- Wynik: `scripts/film-panelu/wynik/` (poza gitem). Gotowe filmy kopiuj do `~/Videos/panel-rezerwacji/`. Filmów nie dodawaj do repo.
- Render sam się zatrzyma, gdy przycisk zmienił nazwę albo kursor w niego nie trafia. Popraw wtedy krok w scenariuszu, nie panel.
- Po większej zmianie panelu nagraj ponownie odcinki, których dotyczy.

## Kontrola przed oddaniem

1. Arkusz klatek: `ffmpeg -i film.mp4 -vf "fps=1/3,scale=640:-1,tile=4x5" -frames:v 1 arkusz.png` i obejrzyj go. Szukaj: uciętych napisów, pustych klatek, kursora obok celu, napisu niezgodnego z tym, co widać.
2. Dźwięk: jest przez cały film, ok. −21 LUFS bez lektora, −16 LUFS z lektorem, szczyt poniżej −1 dB.
3. Powiedz wprost, że muzyki i głosu nie słyszysz i ocenia je użytkownik.
4. Przed publiczną rolką: licencja czcionki (Helvetica) i wzoru głosu lektora, jeśli jest lektor.

## Inne style (galeria 32 stylów)

Źródło: `github.com/ryansimmpson/reels-edit` (MIT), silnik HyperFrames. Wymaga Node, ffmpeg i Pythona 3.11; działa na Windowsie po poprawkach ścieżek, ale wycinanie osoby z tła jest tam napisane pod Maca (u nas: RobustVideoMatting na karcie graficznej).

- Nie instaluj całości do `~/.claude/skills`: 32 obce skille włączałyby się same. Sklonuj do folderu roboczego i weź jeden styl.
- Styl z galerii bierzemy do rolek. Odcinki dla obsługi zostają w `katalog`, żeby wyglądały jak seria.
- Obcą rolkę, która się podoba, rozkłada na ujęcia `github.com/JuneYaooo/rea-video` (niesprawdzone u nas).
