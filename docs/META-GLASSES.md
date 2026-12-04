# Okulary Meta + Claude — raport (4.12.2026)

Cel: okulary, w których klikam przycisk, okulary robią zdjęcie, a Claude odpowiada według wcześniej
ustawionego trybu (np. „spacer: przyroda” → patrzę na drzewo, klik → „brzoza brodawkowata” + krótko o niej).
Bez mówienia. Moduł Jarvisa (wpis w `docs/POMYSLY.md`).

## Modele i ceny

| Model | Ekran | Gdzie kupić | Cena | Korekcja |
|---|---|---|---|---|
| Ray-Ban Meta Gen 3 | nie (odpowiedź głosem) | PL, meta.com | 1899 zł | od −12,00 do +6,00, zwykły optyk |
| Meta Ray-Ban Display + Meta Neural Band | tak, w prawym szkle, 600×600 | DE/FR/IT, **tylko w sklepie po pokazie** | od 899 € (~3850 zł) | tylko ±4,00, wklejana fabrycznie, 5–8 tyg. |

Display w Polsce nie jest sprzedawany (meta.com/pl: „Not sold in your region”). Oprawka cięższa (~69 g),
szkła standardowo fotochromowe. Bateria realnie 3–4 h.

## Co ustalone

- **Przycisk i zdjęcie:** oficjalne SDK Mety (Wearables Device Access Toolkit) daje aplikacji zdarzenia
  przycisku na oprawce (krótkie/podwójne naciśnięcie — znany błąd: przychodzą oba naraz) i zdjęcie z kamery.
- **Ekran:** aplikacja może wysłać tekst/obraz na ekran Display (`sendContent`), każde wysłanie podmienia cały ekran.
- **Web Apps na Display:** Meta pozwala testować aplikację webową (adres URL) na Display. Niesprawdzone,
  czy ma dostęp do kamery i przycisku — jeśli tak, odpada aplikacja iOS i Xcode.
- **Gotowe projekty:** VisionClaude i ClaudeGlasses — tylko głosowe, bez ekranu. Najbliższa baza do własnej
  aplikacji: oficjalny przykład „Display Access App” z SDK Mety. Gotowego „klik → zdjęcie → AI → ekran” nie ma.
- **Konto deweloperskie:** Wearables Developer Center działa z polskiego konta, weryfikacja tożsamości (IDV:
  dowód + selfie) przeszła. Od 9.12.2026 tryb dewelopera wymaga zweryfikowanego konta.
- **Telefon zawsze przy sobie** (okulary nie łączą się same z Claude). Mac tylko do zbudowania i wgrania
  aplikacji iOS; z darmowym kontem Apple aplikacja wygasa po 7 dniach (Apple Developer 99 $/rok → rok).

## Ryzyka

- **Region:** dostęp do SDK tylko w „krajach wspieranych” (listy brak). Na forum Mety są relacje, że funkcje AI
  przestały działać po aktualizacji z komunikatem „niedostępne w regionie” (m.in. Irlandia). Dla Display
  kupionego w DE i używanego w PL brak relacji (Reddit/X nic nie dały).
- **Gwarancja:** Meta — tylko zakup w kraju wspieranym; przy zakupie w DE zostaje rękojmia sprzedawcy w DE.
- **Korekcja:** przy wadzie powyżej ±4 w prawym oku ekran bez korekcji będzie prawdopodobnie nieostry
  (obraz ekranu jest „w dali”). Obejście: soczewka kontaktowa na prawe oko tylko do Display.
- **Prywatność:** kamera przy funkcjach AI nie zapala diody; zdjęcia otoczenia z ludźmi to RODO.

## Decyzja na dziś

Wybór: **Meta Ray-Ban Display**, bez szkieł korekcyjnych. Gen 3 (PL, 1899 zł) to plan B.

## Alternatywy z kamerą i ekranem (porównanie 4.12.2026)

Budowa samemu odpada: okulary wyglądające normalnie wymagają miniaturowej elektroniki i optyki w szkle.

| Model | Waga | Ekran | Korekcja | Własna aplikacja | Cena UE |
|---|---|---|---|---|---|
| Meta Ray-Ban Display | ~69 g | mono, prawe oko | ±4 (fabrycznie) | DAT SDK (iOS/Android) | 899 € (DE) |
| **Rokid Glasses** | ~49 g | mono zielony | wkładki magnetyczne, zakres niepotwierdzony | SDK CXR, telefon z Androidem, iOS brak | 649–699 € |
| Brilliant Labs Frame | 39 g | mikro-OLED, mono | niepotwierdzona | najbardziej otwarte SDK (Python/Flutter/JS) | ~350 $, status 2026 niejasny |
| RayNeo X3 Pro | 76 g | kolor | dopłata, zakres nieznany | brak potwierdzonego SDK | ~1500 € |
| INMO Air 3 | ciężkie | OLED 1080p | brak danych | brak danych | 900–1100 $ |

- **Rokid** — najbliżej „zwykłych okularów” z kamerą i ekranem, społeczność już robi aplikacje
  (zdjęcie → AI → ekran): https://github.com/Anezium/awesome-rokid. Do sprawdzenia: czy wkładka obejmie −6,5
  na jednym oku (wkładka to zwykłe szkło optyka, więc szansa jest) i czy SDK wymaga Androida.
- Dla żadnego modelu nie potwierdzono różnych mocy na każde oko w zakresie −6,5.

## Źródła

- SDK: https://developers.meta.com/wearables/faq/ · https://wearables.developer.meta.com/docs/develop/dat/display-overview/
- Korekcja: https://www.meta.com/de/ai-glasses/prescription/ · https://uploadvr.com/meta-ray-ban-display-glasses-prescription-support
- Ceny/rynki: https://gsmonline.pl/artykuly/inteligentne-okulary-meta-wreszcie-w-polsce-znamy-ceny · https://mixed-news.com/en/meta-ray-ban-display-uk-749-germany-899-five-markets/
- Region: https://communityforums.atmeta.com/troubleshooting-20/ai-features-stopped-working-on-meta-raybans-173337
- Projekty: https://github.com/mrdulasolutions/visionclaude · https://github.com/Mattp1976/ClaudeGlasses
