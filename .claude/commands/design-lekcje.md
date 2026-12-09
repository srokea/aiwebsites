---
description: Przegląd dzienników projektowych stron — powtarzające się poprawki zamienia w propozycje zasad
argument-hint: "[od RRRR-MM-DD]"
disable-model-invocation: true
---

Przegląd dzienników projektowych. Zakres: $ARGUMENTS (puste = wszystko od ostatniego przeglądu,
data stoi na górze `design/dziennik/LEKCJE.md`).

Kiedy: raz w miesiącu albo po 5 nowych stronach, co nastąpi pierwsze.

1. **Zbierz dane (agent `researcher`, model `sonnet`, w tle).** Ma przeczytać wszystkie
   `design/dziennik/*/log.md` z zakresu, a dodatkowo `git log` folderów tych klientów (commity
   z poprawkami, których nie wpisano do dziennika). Ma zwrócić:
   - poprawki powtarzające się u ≥2 klientów, z liczbą i nazwami;
   - poprawki z kolumną `tak` / `zasada` (Claude mógł je przewidzieć);
   - średnią liczbę poprawek i rund na stronę w porównaniu z poprzednim przeglądem.
   Specyfikacja dla agenta musi być samowystarczalna: ścieżki, format z `design/dziennik/README.md`,
   bez edycji plików.
2. **Porównaj z tym, co już jest zapisane:** `design/dziennik/LEKCJE.md`, sekcja „Powtarzalne
   błędy z praktyki” w `.claude/skills/web-design/SKILL.md`, `design/SNIPPETS.md`, `design/DESIGN.md`.
   Poprawka, która jest już zasadą, a dalej wraca = zasada jest za słaba albo w złym miejscu.
   To ważniejszy wynik niż nowa lekcja.
3. **Zaktualizuj `design/dziennik/LEKCJE.md`:** data przeglądu, liczby, nowe lekcje ze statusem
   (`nowa` / `do zasad` / `w zasadach` / `odrzucona`).
4. **Zaproponuj zmiany zasad** (konkretny tekst + plik) i zapytaj o zgodę, zanim zmienisz
   `SKILL.md` albo `design/*.md` (reguła z CLAUDE.md). Bez zgody nic poza `LEKCJE.md` nie zmieniasz.
5. **Podsumuj zwykłym językiem:** co się powtarza, czy poprawek jest mniej niż przy poprzednim
   przeglądzie, co proponujesz.

Bez commita i pusha, chyba że użytkownik poprosi.
