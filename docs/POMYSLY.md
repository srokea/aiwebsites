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
