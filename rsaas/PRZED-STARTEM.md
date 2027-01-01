# Alticcio: co zostało przed pierwszym prawdziwym gościem

Stan na 1.01.2027. Szczegóły punktów są w `TODO.md` i `README.md`; tu jest tylko lista z podziałem, kto co robi.
System rezerwacji działa. Rezerwacja, zmiana terminu, odwołanie i podgląd w panelu sprawdzone na prawdziwym telefonie i komputerze 1.01.

## 1. Od klienta (bez tego nie ruszymy)

- [ ] Lista stolików: numery, liczba miejsc, od ilu osób. Do tego zdjęcie sali i szkic ustawienia.
- [ ] Domena: kto ma dostęp do `alticcio.pl` i zgoda na przepięcie.
- [ ] Adres e-mail restauracji na zapytania i czy chcą poranny mail z listą dnia.
- [ ] Zasady rezerwacji: największa grupa online, czas przy stoliku, do kiedy można odwołać.
- [ ] Potwierdzone godziny otwarcia i aktualna karta z cenami.
- [ ] 6 zdjęć na stronę główną: aperitivo, makaron, pizza, bar, wino, wnętrze.
- [ ] Kto dostaje konto w panelu: właściciel i osobno obsługa, imiennie.
- [ ] Wybór: formularz z ostrymi czy zaokrąglonymi rogami.

## 2. Prawnik

- [ ] Umowa powierzenia danych (restauracja ↔ agencja) z listą podwykonawców: Supabase, Cloudflare, GitHub i firma od wysyłki maili.
- [ ] Historia wizyt i licznik nieprzyjść: podstawa prawna i 12 miesięcy przechowywania.
- [ ] Polityka prywatności, także dla gości zapisanych przez telefon i z ulicy.
- [ ] Alergia wpisana w komentarzu do rezerwacji: czy potrzebna osobna klauzula.

## 3. Nikodem i Sylwek

- [ ] Cena dla Alticcio: zniżka na start, na jak długo i co potem. Zgoda na case study na piśmie.
- [ ] Podpisana umowa z klientem razem z umową powierzenia.
- [ ] Ktoś, kto zna język, czyta wersję EN, DE i UK.
- [ ] Próba na telefonie i tablecie tego, czego jeszcze nie sprawdzono: przesadzenie gości, mail o anulowaniu przez obsługę, powiadomienie po odwołaniu przez gościa, zapytanie o grupę.

## 4. Claude, gdy będą dane z punktu 1 (wdrożenie po zgodzie)

Kolejność ma znaczenie.

- [ ] Świeża kopia bazy i próbne odtworzenie jej w pustym projekcie (klucz do kopii ma właściciel).
- [ ] Usunięcie danych próbnych: `supabase/demo_tlok_usun.sql`, potem osobno ręczne rezerwacje testowe, bo skrypt ich nie rusza.
- [ ] Prawdziwa sala, zasady i e-mail restauracji w bazie, konta dla obsługi.
- [ ] Domena w Cloudflare, Turnstile, Supabase i `RSAAS_SITES`, limit zapytań na `/api/*`.
- [ ] Maile z domeny restauracji przez Resend, próba, czy nie wpadają do spamu, i poprawka w polityce prywatności.
- [ ] Zdjęcia, zdjęty `noindex` ze strony i polityki prywatności w 4 językach (panel i `/odwolaj/` zostają ukryte), adresy w `hreflang` i `og:`.
- [ ] Cała lista „Sprawdzenie po wdrożeniu” z `README.md` na nowej domenie.
- [ ] Na końcu linki: wizytówka Google, Instagram, Facebook.

## Nie blokuje startu

Zamówienia jedzenia (wyłączone), SMS-y, „Powroty gości”, wirtualny spacer, Supabase Pro.
