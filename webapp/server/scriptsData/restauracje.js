const { scriptTokens } = require("./platformTokens");

// Schemat rozmowy dla restauracji: sprzedajemy rezerwacje stolikow (rsaas/), a nie sama strone.
// Mowimy tylko o tym, co dziala dzis (rsaas/FUNKCJE.md). Cena nie jest ustalona, wiec nie pada.
function buildScript(lead, niche) {
  // komplet, bo edytor w aplikacji moze wstawic kazda z tych rzeczy
  const { primary, p, company, city, cityNear, cityFrom, cityIn, platform, onPlatform, ofPlatform, profile, otherPlatforms, g } = scriptTokens(lead);

  const sections = [
    {
      phase: 1,
      phaseClass: "phase-1",
      title: "Opener",
      content: [
        { type: "text", speaker: "you", html: `Dzień dobry, dodzwoniłem się do ${company}? Tylko zapytam: macie teraz ruch, czy złapałem spokojną chwilę?` },
        {
          type: "branch",
          dot: "no",
          title: "Jest ruch",
          open: false,
          content: [{ type: "text", speaker: "you", html: "Jasne, nie przeszkadzam. O której jutro będzie spokojniej, koło 14?" }, { type: "text", speaker: "them", html: "Tak, po 14." }],
        },
        { type: "text", speaker: "you", html: "A rozmawiam z właścicielem albo menedżerem?" },
        {
          type: "branch",
          dot: "no",
          title: "NIE – to obsługa",
          open: false,
          content: [{ type: "text", speaker: "you", html: "Rozumiem. Kto u Was decyduje o rezerwacjach i kiedy najlepiej tę osobę złapać?" }],
        },
        {
          type: "branch",
          dot: "yes",
          title: "TAK – rozmawiam z decydentem",
          open: true,
          content: [
            { type: "hookTag", variant: "main", label: "Główny hook – rezerwacje" },
            { type: "text", speaker: "you", html: "Mam jedno pytanie: jak dziś przyjmujecie rezerwacje, przez telefon i do zeszytu?" },
            { type: "text", speaker: "them", html: "Tak, dzwonią do nas." },
            { type: "text", speaker: "you", html: "No właśnie. Zrobiliśmy system, w którym gość sam rezerwuje stolik na Waszej stronie, też o 23:00, a Wy widzicie to od razu na telefonie. Nikt nie musi odbierać w środku serwisu. Mógłbym to pokazać na działającym przykładzie, 10 minut?" },
          ],
        },
      ],
    },
    {
      phase: 2,
      phaseClass: "phase-2",
      title: "Wykruszenie – obiekcje",
      content: [
        { type: "branch", dot: "objection", title: "Wystarcza nam telefon", content: [{ type: "text", speaker: "you", html: "Jasne, telefon zostaje. Rezerwacje telefoniczne wpisujecie w ten sam panel, więc wszystko jest w jednym miejscu i nikt nie posadzi dwóch grup przy jednym stoliku. A ile razy w piątek wieczorem nikt nie zdążył odebrać?" }] },
        { type: "branch", dot: "objection", title: "Goście nie przychodzą", content: [{ type: "text", speaker: "you", html: "Dlatego dzień wcześniej gość dostaje mail z przypomnieniem i jednym kliknięciem może odwołać. Stolik od razu wraca do puli, a Wy przy numerze widzicie, że ktoś już kiedyś nie przyszedł." }] },
        { type: "branch", dot: "objection", title: "Mamy już taki system", content: [{ type: "text", speaker: "you", html: "Super. A płacicie tam od gościa, czy stały abonament? I czy rezerwacja jest na Waszej stronie, czy w cudzej aplikacji, obok konkurencji?" }] },
        { type: "branch", dot: "objection", title: "Za trudne dla obsługi", content: [{ type: "text", speaker: "you", html: `To jedna lista na telefonie: kto, o której, ile osób. Pokażę ją i ${g("sam Pan oceni", "sama Pani oceni")}, czy kelner ogarnie to w pięć minut.` }] },
        { type: "branch", dot: "objection", title: "Ile to kosztuje?", content: [{ type: "text", speaker: "you", html: "Zależy od wielkości lokalu i od tego, czy robimy też stronę. Najpierw pokażę, jak działa, i od razu podam konkretną kwotę. Bez prowizji od gościa." }] },
        { type: "branch", dot: "objection", title: "Nie mam czasu", content: [{ type: "text", speaker: "you", html: "Rozumiem, w gastronomii to norma. To może poniedziałek albo wtorek przed otwarciem, 10 minut?" }] },
      ],
    },
    {
      phase: 3,
      phaseClass: "phase-3",
      title: "Closer",
      content: [
        { type: "text", speaker: "you", html: "Super. Wolicie, żebym wpadł na miejsce, czy pokazał przez telefon?" },
        { type: "text", speaker: "you", html: `To <em>[data]</em> o <em>[godzina]</em>. Wyślę na ten numer link, zrobi ${g("Pan", "Pani")} próbną rezerwację jak gość, a ja pokażę, jak to widać u obsługi. Do usłyszenia!` },
      ],
    },
    {
      phase: 4,
      phaseClass: "phase-4",
      title: "Call Back",
      content: [
        { type: "text", speaker: "you", html: `Dzień dobry, tu <em>[Twoje imię]</em>, rozmawialiśmy o rezerwacjach stolików dla ${company}. Dobra chwila, czy jest ruch?` },
        { type: "text", speaker: "you", html: `Chciałem dokończyć temat: znajdzie ${g("Pan", "Pani")} 10 minut przed otwarciem, żebym pokazał, jak to działa?` },
      ],
    },
  ];

  return { title: `Cold Call – ${niche?.name || "Restauracje"}`, subtitle: "Scheme rozmowy · Hook: rezerwacja stolika bez telefonu", sections, differences: [] };
}

module.exports = { buildScript };
