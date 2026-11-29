# Projekt zarchiwizowany (22.11.2026)

Akcja GTA zakończona. Nic nie zostało usunięte: kod, konfiguracja, klipy, baza i logowania leżą na miejscu. Wyłączone jest tylko to, co startowało razem z Windows.

## Co wyłączono

| Element | Stan | Jak przywrócić |
|---|---|---|
| Zadanie „GTA clipper zdalne sterowanie” (nasłuch poleceń z ntfy przy logowaniu) | wyłączone | `schtasks /Change /TN "GTA clipper zdalne sterowanie" /ENABLE` |
| Zadanie „GTA clipper noc 17.11” (jednorazowa sesja z 17.11) | wyłączone | niepotrzebne; usunięcie: `schtasks /Delete /TN "GTA clipper noc 17.11" /F` |
| Autostart Ollamy (`Ollama.lnk` w folderze Autostart) | przeniesiony do `data/archiwum_autostart/` | skopiuj plik z powrotem do `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\` albo uruchamiaj Ollamę ręcznie |

Zainstalowane programy (Ollama, yt-dlp, model `qwen2.5:7b`, środowisko `.venv`) zostały; nie działają, dopóki ich nie uruchomisz.

## Powrót do projektu

1. Uruchom Ollamę (menu Start albo `ollama serve`).
2. W folderze `gta-clipper`: `.venv\Scripts\python.exe -m clipper.cli live <kanały>` (opis w `README.md`).
3. Logowanie do YouTube w trybie testowym wygasa po 7 dniach, więc najpewniej trzeba będzie zrobić `clipper auth` od nowa.
4. Skrót na Macu do zdalnego sterowania zadziała dopiero po ponownym włączeniu zadania „GTA clipper zdalne sterowanie”.
