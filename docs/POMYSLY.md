# Pomysły na później

Rzeczy, do których warto wrócić. Każdy wpis: co to, po co nam, co blokuje.

## Agent Reach (dostęp Claude'a do YouTube'a, Reddita, X i innych)

- **Co to:** [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach), MIT. Daje agentowi
  czytanie i przeszukiwanie kilkunastu serwisów bez płatnych API.
- **Po co nam:** research przed rozmową z klientem (co o firmie piszą ludzie), szukanie inspiracji,
  podglądanie, co działa u konkurencji w danej niszy.
- **Jak bezpiecznie:** tylko źródła publiczne, bez logowania (YouTube, Reddit, GitHub, RSS).
- **Czego nie robić:** część zalogowana (Instagram, LinkedIn, X) działa na kopii sesji z Chrome.
  Te serwisy banują konta za automaty, więc jeśli już, to na koncie zapasowym, nigdy na firmowym.
- **Stan:** niezainstalowane. Do sprawdzenia, czy da się włączyć same publiczne źródła.

## last30days (skill: co rośnie na Reddicie, X, YouTube i TikToku) — pod markę osobistą

- **Co to:** [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill), skill do
  Claude Code (~80k gwiazdek). Zbiera posty z ostatnich 30 dni i układa tematy wg zaangażowania.
  Przykład: `last30days what's exploding in AI?` → do 10 rosnących tematów z liczbami.
- **Po co nam:** marka osobista w przyszłości — tematy na rolki/posty, zanim się przejedzą.
  Nie do stron klientów.
- **Uwaga:** „viral jutra” i „wykrywa niezapowiedziane produkty z patentów” to obietnice z rolki,
  bez dowodu. Rdzeń (ranking tego, co już rośnie) prawdopodobnie działa.
- **Przed instalacją:** przeczytać README — jakie klucze API (X i TikTok zwykle płatne/ograniczone),
  koszt na zapytanie, co wysyła na zewnątrz. Klucze do `.env`, nigdy do repo.
- **Stan:** niezainstalowane. Źródło: rolka https://www.instagram.com/reel/DgiM1K6JVHc/ (raport 2026-12-04).
  Pokrewne: Agent Reach wyżej (też czyta Reddit/X/YouTube) — wybrać jedno.

## Mirroir MCP (Claude Code steruje iPhonem przez MacBooka)

<!-- ODNOGA JARVISA: to ma być boczny skill Jarvisa („side Jarvis skill”), nie osobne narzędzie agencji.
     Przy budowie Jarvisa dodać jako jego moduł łączący MacBooka z iPhonem (przez MCP).
     Pokrewny moduł Jarvisa na Macu: CallJarvis (nagrywanie cold calli → brief → Przypomnienia/Kontakty/ntfy). -->

- **Odnoga Jarvisa:** docelowo boczny skill Jarvisa (łącznik MacBook ↔ iPhone), dodać przy jego budowie.
- **Co to:** [jfarcand/mirroir-mcp](https://github.com/jfarcand/mirroir-mcp), otwarte. Serwer MCP,
  który przez iPhone Mirroring w macOS 15+ robi zrzuty ekranu telefonu, tapy, swipe'y i pisze.
  Zwykły iPhone, bez jailbreaka i Xcode. Instalacja: `claude mcp add --transport stdio mirroir -- npx -y mirroir-mcp`
  (pierwsze uruchomienie prosi o uprawnienia *Nagrywanie ekranu* i *Dostępność*). Źródło: rolka z 29.11
  (`reels/raporty/2026-11-29-jarvis-i-testy.md`).
- **Po co nam:** rzeczy, które są tylko w aplikacjach na telefon i nie mają API (Booksy Biz,
  aplikacja Instagrama, wizytówka Google w apce), test stron klientów na prawdziwym Safari w iPhonie,
  powtarzalne przeklikiwanie. Na GitHub nie jest potrzebne — tam Claude ma już `gh` w terminalu.
- **Warunek:** działa tylko na MacBooku (Nikodem ma), nie na PC z Windowsem. Sesja Claude Code musi
  chodzić na Macu.
- **Jak bezpiecznie:** od razu zablokować w konfiguracji Wallet, bank, menedżer haseł, apki z kodami
  2FA. Wszystko, co wychodzi na zewnątrz (publikacja, wiadomość, zmiana konta), dalej tylko po zgodzie
  w rozmowie — tak samo jak `wrangler deploy` czy `git push`.
- **Koszt:** każdy krok to zrzut ekranu dla modelu, więc drogo przy długich zadaniach. Szukać trybu
  „nagraj raz, odtwarzaj bez modelu” (ich strona to obiecuje) do rzeczy powtarzalnych.
- **Stan:** niezainstalowane. Pierwszy krok: instalacja na MacBooku i test na jednym prostym zadaniu.

## Okulary Meta + Claude (VisionClaude / własna aplikacja na przycisk)

<!-- ODNOGA JARVISA: moduł „oczy” Jarvisa, obok Mirroir (MacBook ↔ iPhone). -->

- **Odnoga Jarvisa:** moduł „oczy”: okulary → telefon → Claude. Dodać przy budowie Jarvisa, obok Mirroir.
- **Co to:** [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT) łączy Ray-Ban Meta
  i iPhone'a z Claude Code przez MCP. Tylko głos, bez ekranu Display, wymaga Maca. Rolka z 4.12
  (`reels/raporty/2026-12-04-linki.md`).
- **Nasza wersja (lepsza):** własna aplikacja na przycisk zamiast głosu. Klik na oprawce → zdjęcie →
  Claude API z trybem ustawionym wcześniej (np. „spacer: przyroda”) → tekst na ekranie Display albo głos.
  Baza: oficjalny przykład „Display Access App” z SDK Mety. Sprawdzić najpierw Web Apps na Display —
  może wystarczy strona na Cloudflare zamiast aplikacji iOS.
- **Raport i ryzyka:** `docs/META-GLASSES.md` (region, gwarancja, korekcja, ceny).
- **Stan:** konto deweloperskie zweryfikowane, okularów jeszcze nie ma. Kroki w `TODO.md`.

## Umami (statystyki odwiedzin dla klientów)

- **Co to:** statystyki bez cookies, na naszym serwerze.
- **Po co nam:** „w tym miesiącu stronę odwiedziło 340 osób" to argument przy przedłużaniu abonamentu.
- **Co blokuje:** musi być dostępne z internetu (publiczny adres w tunelu Cloudflare), a każda strona
  klienta dostaje skrypt i dopisek w polityce prywatności.

## Licznik opinii z Booksy

- Część klientów pokazuje na stronie opinie z Booksy, a nie z Google. Booksy nie ma otwartego API.
- Do sprawdzenia: czy klient może dać nam dostęp partnerski albo czy wystarczy ręczna aktualizacja
  raz w miesiącu.

## Automatyczne odpowiedzi na opinie (wersja 2 „Opinii Google")

- Wymaga wniosku o dostęp do API wizytówki Google (wizytówka zweryfikowana od 60 dni).
- Sens dopiero po pierwszym płacącym kliencie na wersję 1.

## Skill do zdjęć

- Zmniejszanie, kadrowanie i konwersja do WebP przed wstawieniem na stronę (biblioteka sharp).
- Kadry i waga zdjęć to najczęstszy powód poprawek.
