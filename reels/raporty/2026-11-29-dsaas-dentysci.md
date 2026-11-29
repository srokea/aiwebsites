# DSaaS: automatyzacje dla gabinetów stomatologicznych w Polsce (29.11.2026)

Źródło pomysłu: https://www.instagram.com/reel/DfsZSmYAcIc/ (Hamza Baig, „sprzedaj dentyście za 20 000 $/rok”).
Research: agent `researcher` (Sonnet) + uwagi głównej sesji. [Ź] = ze źródła, [S] = szacunek, [?] = nie ustalono.

## Werdykt rolki: ŚRODEK

Makieta „Brightside Dental” to pokazówka, „20 000 $/rok” bez dowodu, cel: „comment AUTOMATION”.
Każdy krok da się zbudować, ale **w Polsce połowa z nich to mina**:
- wywiad medyczny online + zapis do programu gabinetu = dane zdrowotne (RODO art. 9) i dokumentacja medyczna,
- „AI analizuje historię zdrowia i wysyła poradnik” = ryzyko wyrobu medycznego (MDR) i systemu wysokiego ryzyka (AI Act),
- „negatywna ankieta → recepcja, pozytywna → opinia Google + rabat” łamie zasady Google dwa razy:
  filtrowanie opinii (review gating) i nagroda za opinię. Do tego rabat to reklama podmiotu leczniczego.

## Rynek

- ok. 43 tys. praktykujących dentystów (NIL/Dentonet, koniec 2025), GUS: ok. 37 tys. z pacjentem.
- ok. **20–25 tys. aktywnych gabinetów** [S]; 22 049 widocznych w Google Maps (Scrap.io, 08.2026).
- 93% praktyk prywatnych, zwykle jednoosobowych (OKO.press); z NFZ tylko 5239 gabinetów (I kw. 2025) i spada.
- woj. łódzkie: ok. 1000–1400 gabinetów [S] — dokładnie policzymy agentem `lead-scraper`.
- marż i wydatków na marketing w PL nie znaleziono [?].

## Konkurencja (ceny/mies.)

| Kto | Co ma | Cena |
|---|---|---|
| ZnanyLekarz | profil, rezerwacje, SMS, opinie, AI (Noa — głos, notatki) | 399–699 zł netto + 22–32 zł za nowego pacjenta, umowy 12 mies. |
| Kliniki.pl | profil, opinie, kalendarz, SMS, pakiety AI | 197–997 zł netto + dodatki |
| Programy gabinetowe (eGabinet/Dr100, ProDentis, FELG Dent, SmartDental, Estomed, Asseco) | dokumentacja, kalendarz, część z SMS | ok. 150–550 zł (źródła słabej jakości) |
| Medfile, Booksy, Calendesk, Reservio | uniwersalne rezerwacje | 0–145 zł |

Rezerwacja i SMS to standard — tym nie wygramy. **Luka [S]:** nikt nie daje w pakiecie własnej
dobrej strony + lokalnego SEO + regularnych opinii Google + przypomnienia o przeglądzie,
bez prowizji od pacjenta i bez trzymania pacjenta na swojej platformie (jak ZnanyLekarz).

## Prawo (do potwierdzenia z prawnikiem od danych medycznych)

- Wolno informować o świadczeniach; zakaz reklamy podmiotów leczniczych (art. 14 ustawy
  o działalności leczniczej) nadal obowiązuje, choć Kodeks Etyki Lekarskiej od 2025 złagodniał.
- Bezpieczne [S]: strona informacyjna, przypomnienie o wizycie, neutralna prośba o opinię
  (bez nagrody, wszystkim), informacyjne przypomnienie o przeglądzie.
- SMS/mail marketingowy: osobna zgoda (Prawo komunikacji elektronicznej, art. 398).
- Nie dotykamy: wywiadu medycznego, dokumentacji, integracji z EDM/P1, AI na danych zdrowotnych.

## Co by się dało sprzedać

**„Gabinet bez dziur w grafiku”**: strona + lokalne SEO + formularz/rezerwacja terminu
(bez danych zdrowotnych, do recepcji) + przypomnienie o wizycie + neutralna prośba o opinię
+ przypomnienie o przeglądzie co 6 mies. Technicznie to w 80% RSaaS + produkt „Opinie Google”.
Cena [S]: start 1500–3000 zł + **250–450 zł/mies.** + SMS. Poniżej ZnanyLekarz, bez prowizji.

Dla jakiego gabinetu: prywatny, 1–2 fotele, mniejsze miasto, słaba albo brak strony, bez agencji.

Ryzyka: dane zdrowotne „wpełzające” w formularz (pole „co boli?”), program gabinetowy już ma SMS,
przepisy o reklamie, brak integracji z ich kalendarzem (podwójne grafiki), brak danych o tym,
czy dentyści płacą agencjom.

**Prostsze nisze tym samym silnikiem:** weterynarze (dane zwierząt, właściciel = zwykłe dane
osobowe — najłatwiej prawnie [S]), fizjoterapia i kosmetologia (umiarkowane ryzyko, tylko kontakt
w formularzu).

## Następny krok (tani test przed budową)

1. `lead-scraper`: gabinety stomatologiczne Bełchatów + Piotrków + Radomsko — ile mają stron,
   ocen, opinii, czy są na ZnanyLekarz.
2. 5–10 rozmów: „ile płacicie za ZnanyLekarz / program, czy brakuje pacjentów na przeglądy,
   czy zapłacilibyście ok. 300 zł/mies. bez prowizji?”.
3. Dopiero przy 2–3 „tak” — wersja dla gabinetów na bazie RSaaS.

## Źródła

- NIL sprawozdanie 2024: https://nil.org.pl/uploaded_files/documents/doc_1758536379_ru028-25-ix-sprawozdanie-za-rok-2024.pdf
- Scrap.io baza dentystów: https://scrap.io/pl/baza-dentystow
- GUS/Bankier: https://www.bankier.pl/wiadomosc/W-Polsce-przybywa-medykow-Najnowsze-dane-GUS-9187857.html
- mp.pl NFZ: https://www.mp.pl/pacjent/stomatologia/aktualnosci/352310,stomatolodzy-coraz-rzadziej-na-nfz
- OKO.press: https://oko.press/nielatwo-byc-dinozaurem-stomatologia-publiczna-wciaz-zyje-ale-co-to-za-zycie
- meetergo ceny: https://meetergo.com/pl/blog/oprogramowanie-rezerwacji-gabinet-lekarski
- Kliniki.pl: https://www.kliniki.pl/wspolpraca/pakiety/
- Dental Business Lab: https://dentalbusinesslab.pl/porownania/najlepsze-oprogramowanie-dla-gabinetu-stomatologicznego-2026
- Docplanner Noa: https://itbrief.co.uk/story/docplanner-rolls-out-ai-voice-booking-agent-with-twilio
- rp.pl reklama: https://www.rp.pl/prawo-dla-ciebie/art40639991-znika-zakaz-reklamy-dla-lekarzy-ale-nie-bedzie-dowolnosci
- OIL Łódź: https://oil.lodz.pl/prawo/najnowsze-informacje-prawne/reklama-w-dzialalnosci-leczniczej-lekarza.html?pdf=1
- Taylor Wessing AI Act/MDR: https://www.taylorwessing.com/de/interface/2024/ai-act-sector-focus/medical-devices-and-the-eu-ai-act-ai-act
- Pke zgoda: https://poradnikprzedsiebiorcy.pl/-prawo-komunikacji-elektronicznej-i-zgoda-marketingowa
- mp.pl e-rejestracja (koszt SMS): https://www.mp.pl/empendium/e-rejestracja-email
- Zunapro: https://www.zunapro.com/poland/pl/strona-dentysta-cena
