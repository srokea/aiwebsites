# Brief: Perfect Smile (Bełchatów)

Folder projektu: `clients/stomatolodzy/active/perfect-smile/`

> Każda informacja ma źródło: Google, Facebook, Instagram, Booksy albo rozmowa z klientem.
> To, czego klient nie potwierdził, oznacz **DO POTWIERDZENIA** i nie wstawiaj na stronę jako faktu.
> Niczego nie zmyślamy: cen, opinii, godzin, usług ani e-maila.

**Status:** lead, koncepcja strony + DSaaS na pierwszą rozmowę (decyzja 29.11.2026). Klient jeszcze nic nie wie.
Źródła zebrane 29.11.2026: Google Maps (dwie wizytówki), ZnanyLekarz (`znanylekarz.pl/placowki/perfect-smile2`),
ich obecna strona `perfect-smile.info` (wtyczka „w przebudowie”, jedyna treść: link do Facebooka).
Archiwum starej strony (Wayback) niedostępne z naszych narzędzi.

## Wariant strony
**Pro+** — gabinet nie ma rezerwacji online (ZnanyLekarz: „Zapytaj o termin”, „nie określiła jeszcze terminów”),
a my sprzedajemy DSaaS: formularz „Poproś o termin” + panel recepcji + przypomnienia (`dsaas/SPEC.md`).

- Czy klient używa Booksy albo innego systemu rezerwacji? **Nie znaleziono** (Booksy brak; ZnanyLekarz bez kalendarza). Jaki program gabinetowy — DO POTWIERDZENIA.
- Czy chce rezerwacji wprost na stronie? Założenie robocze: **nie** — prośba o termin, recepcja oddzwania. DO POTWIERDZENIA.
- Główne CTA: **„Poproś o termin”** (formularz DSaaS) + **telefon** wybranej lokalizacji.

## Dane firmy
- **Nazwa** (Google): „Perfect Smile Anna Ostrowska-Goździewicz”; na ZnanyLekarz „Perfect Smile”. Kategoria Google: Klinika stomatologiczna.
- **Właściciel / osoba do kontaktu:** lek. dent. Anna Ostrowska-Goździewicz (Google, ZnanyLekarz).
- **Ile osób pracuje:** wiele — ZnanyLekarz: placówka z „dużym zespołem” i specjalizacjami (niżej). Nazwiska pozostałych lekarzy: brak w źródłach, DO POTWIERDZENIA. Teksty w liczbie mnogiej („zapraszamy”).
- **Lokalizacje (dwie, obie Google Maps 29.11):**
  | Kod | Adres | Telefon | Google |
  |---|---|---|---|
  | `lok-1` | ul. Lucjana Nehrebeckiego 8, 97-400 Bełchatów | 727 535 444 | 4,7 ★, 217 opinii |
  | `lok-2` | ul. Budryka 2/1B, 97-400 Bełchatów | 575 535 444 | 4,6 ★, 85 opinii |
  ZnanyLekarz pokazuje tylko Nehrebeckiego 8. Nazwy lokalizacji na stronę (np. „Centrum”, „Budryka”) — DO POTWIERDZENIA; roboczo nazwy ulic.
- **E-mail:** brak w źródłach — DO POTWIERDZENIA (potrzebny też jako `notify_email` DSaaS).
- **NIP:** 7692002176 (ZnanyLekarz) — tylko do polityki prywatności (administrator danych), DO POTWIERDZENIA pełnej nazwy firmy.
- **Domena:** `perfect-smile.info` — mają, strona wyłączona („w przebudowie”). Koncepcja na adresie tymczasowym `*.pages.dev`.

## Godziny otwarcia
Obie wizytówki Google: **niedziela — zamknięte**. Pozostałych dni nie udało się odczytać (29.11) — **DO POTWIERDZENIA** dla każdej lokalizacji osobno.
Na koncepcji: sekcja godzin z oznaczeniem do uzupełnienia, bez „Otwarte teraz”.

## Social media i rezerwacje
- **Facebook:** `https://www.facebook.com/belchatowstomatologdentysta` (link z ich strony „w przebudowie”). Treści profilu nie czytaliśmy — DO POTWIERDZENIA, czy to aktualny profil.
- **Instagram:** nie znaleziono.
- **TikTok:** nie znaleziono.
- **Booksy:** brak.
- **ZnanyLekarz:** `https://www.znanylekarz.pl/placowki/perfect-smile2` (5,0 ★, 3 opinie, bez rezerwacji online).
- **Link do wystawienia opinii w Google:** DO POTWIERDZENIA — weźmiemy z wizytówek (dwa osobne linki, po jednym na lokalizację) do strony `/opinia/`. Nie zgadujemy.

## Usługi
Specjalizacje (ZnanyLekarz, „Nasze specjalizacje”, dosłownie):
- Stomatologia
- Ortodoncja
- Chirurgia stomatologiczna
- Protetyka
- Stomatologia dziecięca
- Periodontologia

Wybrane usługi (ZnanyLekarz, FAQ: „Oferta Perfect Smile obejmuje 64 usług”, dosłownie): aparaty ruchome, leczenie próchnicy,
stomatologia estetyczna, chirurgia stomatologiczna, protezy, Wybielanie zębów, piaskowanie, fluoryzacja zębów,
profilaktyka próchnicy, lakowanie zębów.

Z opisu placówki (ZnanyLekarz): ortodoncja, stomatologia dziecięca i dorosłych, chirurgia, protetyka, wybielanie,
piaskowanie, leczenie kanałowe, korony, mosty, implanty, usuwanie złogów.
Pełna lista 64 usług — DO POTWIERDZENIA.

## Cennik
Brak cen we wszystkich źródłach. Decyzja robocza: **bez cennika**, zdanie „Koszt leczenia omawiamy na konsultacji” + telefon. DO POTWIERDZENIA, czy chcą podać ceny podstawowe (przegląd, higienizacja).

## Opinie
- **Ocena i liczba opinii:** Google 4,7 ★ (217) — Nehrebeckiego 8; 4,6 ★ (85) — Budryka 2/1B (stan 29.11.2026). ZnanyLekarz 5,0 ★ (3).
  Na stronie: liczba z atrybutem `data-opinie` (licznik opinii), nie tylko na sztywno.
- **Cytaty** (ZnanyLekarz, dosłownie, do ostatniego pełnego zdania):
  - Karina, 13.10.2025: „Cudowna opieka nad pacjentem , szczegółowe wyjaśnienia, profesjonalizm polecam serdecznie .”
  - Jolanta, 9.08.2024: „Pani doktor sympatyczna, kompetentna, zawsze wszystko dokładnie tłumaczy, ma super podejście do dzieci.”
  - Katarzyna, 12.03.2026: „Wizyta w bardzo przyjemniej atmosferze, podejście do pacjenta na wysokim poziomie pani doktor wspaniałą kobieta i bardzo profesjonalna.”
  Opinii z Google nie pobraliśmy — przy budowie można dobrać 2–3 z wizytówek (dosłownie). Na stronie zostawiamy literówki/interpunkcję autorów bez poprawiania, ewentualnie poprawiamy tylko spacje przed przecinkami — DO DECYZJI.

## O firmie
Z opisu placówki (ZnanyLekarz, fragmenty dosłowne):
- „Nasza nowoczesna przychodnia stomatologiczna oferuje szeroki wachlarz BEZBOLESNYCH usług” (dalej lista usług jak wyżej).
- „U nas znajdziesz doświadczoną kadrę, profesjonalne podejście do pacjenta, nowoczesny sprzęt, miłą atmosferę.”

Uwaga prawna (art. 14 ustawy o działalności leczniczej — informacja, nie reklama): na stronie bez „BEZBOLESNYCH”
wielkimi literami jako obietnicy efektu i bez superlatyw. Tekst „O nas” przepisujemy informacyjnie, do akceptacji klienta.

## Styl i branding
- **Skąd bierzemy paletę:** brak logo i materiałów (strona wyłączona, Facebooka nie czytaliśmy). DO POTWIERDZENIA: logo, kolory szyldu.
- **Kolory:** do czasu materiałów — Styl 00 (Default) z `design/STYLES.md`: biel / `#EFF8F7` / tekst `#15211F`, akcent `#0F6F66` (spokojny morski — pasuje do gabinetu, nie „szpitalny” niebieski).
- **Typografia / nastrój:** spokojnie, czysto, zaufanie; bez klinicznego chłodu i bez „luksusowej” stylistyki estetycznej.
- **Styl z `design/STYLES.md`:** Styl 00.

## Zdjęcia
`photos/` puste. Brak zdjęć gabinetu, zespołu i logo. Do koncepcji: zdjęcia z ich wizytówek Google/Facebooka
(tylko na koncepcję, nie na produkcję bez zgody) albo układ bez zdjęć ludzi. **Brakuje do budowy.**

## Ton i copy
- Forma: **Pani/Pan** na stronie; w mailach DSaaS bezosobowo („Dzień dobry, {imię}”) — spójnie, bez „Ty”.
- Słowa klienta: „przychodnia stomatologiczna”, „doświadczona kadra”, „podejście do pacjenta”, „miła atmosfera” (ZnanyLekarz).
- Czego unikać: promocji, rabatów, „najlepszy”, obietnic efektów, „bezbolesne” jako gwarancji; żargonu medycznego bez wyjaśnienia.

## Czego klient nie chce
Nieznane (brak rozmowy).

## Do potwierdzenia z klientem
1. Godziny otwarcia obu lokalizacji (pon.–sob.).
2. Nazwy lokalizacji na stronę i która jest główna; czy obie przyjmują te same specjalizacje.
3. Zespół: lekarze, specjalizacje, zdjęcia (zgoda na publikację wizerunku).
4. E-mail gabinetu (kontakt i powiadomienia z formularza).
5. Logo, kolory, zdjęcia gabinetu.
6. Ceny podstawowe czy „omawiamy na konsultacji”.
7. Program gabinetowy / kalendarz, z którego korzystają; czy chcą przypomnień od nas.
8. Linki do wystawiania opinii (obie wizytówki).
9. Czy profil Facebook jest aktualny; czy mają Instagram.
10. Pełna nazwa firmy do polityki prywatności (NIP 7692002176).
11. Treść „O nas” (bez obietnic efektów) — akceptacja.
