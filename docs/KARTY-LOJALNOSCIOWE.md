# Karty lojalnościowe w portfelu telefonu

**Status:** projekt od 1.01.2027, nic nie zbudowane.

**Co to:** klient skanuje QR albo dotyka stojaka NFC i dostaje kartę z pieczątkami do Apple Wallet lub
Google Wallet, bez instalowania aplikacji. Obsługa skanuje kartę i dobija pieczątkę.

**Dla kogo:** barber, detailing, kawiarnia, restauracja. Miejsca, do których się wraca.

## Kroki

1. **Popyt:** zapytać 2–3 obecnych klientów, czy używają pieczątek i czy zapłaciliby za wersję w telefonie.
2. **Próba:** jeden klient na gotowej platformie (PassKit, ok. 40 $/mies. według notatki z 9.12.2026). Przed założeniem
   konta sprawdzić firmę, cenę i umowę o danych.
3. **Decyzja:** ile osób dodało kartę, ile wróciło, czy klient chce płacić dalej.
4. **Własna wersja**, tylko gdy próba wyjdzie.

## Własna wersja: co trzeba zbudować

- Baza: lokale, karty, pieczątki, nagrody. Dane jednego lokalu niewidoczne dla drugiego.
- Karta na iPhone'a: podpisany plik `.pkpass`, konto Apple Developer (99 $/rok), aktualizacja po pieczątce.
- Karta na Androida: Google Wallet API, konto wydawcy (na start tryb demo, publikację trzeba zgłosić).
- Skaner dla obsługi: strona w przeglądarce telefonu, z logowaniem i blokadą podwójnej pieczątki.
- Strona zapisu pod QR, z klauzulą RODO i osobną zgodą na powiadomienia marketingowe.

## Ograniczenia

- Android: do 3 powiadomień na dobę na kartę; zasięg i treść podpowiedzi przy lokalu ustala Google.
- iPhone: kartę przy lokalu pokazuje system według własnych zasad, nie zawsze.
- Barberzy często mają już program lojalnościowy w Booksy.

## Do ustalenia

- Cena dla klienta (musi pokryć platformę).
- Koszt po stronie Google, niepotwierdzony.
- Czy łączyć z RSaaS (pieczątka za odbytą rezerwację).

Źródła: wpis w `docs/POMYSLY.md` i rolki w `Prywatne-Jarvis/reels/baza/agencja-sprzedaz/`.
