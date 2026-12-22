const { scriptTokens } = require("./platformTokens");

// Generyczny scheme rozmowy dla nisz, dla ktorych nie ma jeszcze dedykowanej tresci
// (na wzor kosmetyczek, ale bez branzowych szczegolow). Mozna pozniej podmienic
// na plik dedykowany danej niszy w server/scriptsData/<slug>.js.
function buildScript(lead, niche) {
  // komplet, bo edytor w aplikacji moze wstawic kazda z tych rzeczy
  const { primary, p, company, city, cityNear, cityFrom, cityIn, platform, onPlatform, ofPlatform, profile, otherPlatforms, g } = scriptTokens(lead);

  const sections = [
    {
      phase: 1,
      phaseClass: "phase-1",
      title: "Opener",
      content: [
        { type: "text", speaker: "you", html: `Dzień dobry, dodzwoniłem się do ${company}?` },
        { type: "text", speaker: "you", html: `Super, a czy rozmawiam z ${g("właścicielem", "właścicielką")}?` },
        { type: "flowArrow" },
        {
          type: "branch",
          dot: "no",
          title: "NIE – to nie właściciel/ka",
          open: false,
          content: [
            { type: "text", speaker: "you", html: `Jasne, a kiedy mogę się ${g("z nim", "z nią")} skontaktować?` },
            { type: "text", speaker: "them", html: "Proszę zadzwonić później." },
            { type: "text", speaker: "you", html: `Dzwonię w sprawie ${platform} / działalności internetowej.` },
          ],
        },
        {
          type: "branch",
          dot: "yes",
          title: "TAK – rozmawiam z właścicielem/ką",
          open: true,
          content: [
            { type: "hookTag", variant: "main", label: `Główny hook – ${p.name}` },
            {
              type: "text",
              speaker: "you",
              html: `Świetnie, wie ${g("Pan", "Pani")} co, widziałem ostatnio ${g("Pana", "Pani")} ${profile} ${onPlatform}${otherPlatforms}. Tak się składa, że jestem studentem informatyki ${cityNear} i żeby wspomóc swoje portfolio, zacząłem robić strony internetowe dla lokalnych biznesów. Przygotowałem już jedną specjalnie dla Was. Mielibyście może 5-10 minut w tym albo przyszłym tygodniu, żebym pokazał przykładowy koncept?`,
            },
          ],
        },
      ],
    },
    {
      phase: 2,
      phaseClass: "phase-2",
      title: "Wykruszenie – obiekcje",
      content: [
        {
          type: "branch",
          dot: "objection",
          title: "Nie jesteśmy zainteresowani",
          content: [{ type: "text", speaker: "you", html: "Jasne, rozumiem. Z ciekawości zapytam tylko – chodzi np. o budżet, czy po prostu nie jest to teraz priorytet?" }],
        },
        {
          type: "branch",
          dot: "objection",
          title: p.objectionTitle,
          content: [
            {
              type: "text",
              speaker: "you",
              html: `Rozumiem, to super że już tam działacie. Strona nie zastępuje ${platform}, tylko zbiera wszystko w jednym miejscu: cennik, opinie, zdjęcia, kontakt – i pomaga wypaść lepiej w Google. Czy ${g("byłby Pan otwarty", "byłaby Pani otwarta")} zobaczyć przykładowy koncept?`,
            },
          ],
        },
        {
          type: "branch",
          dot: "objection",
          title: "Nie mam czasu",
          content: [{ type: "text", speaker: "you", html: "Jasne, rozumiem. W takim razie zadzwonię w innym terminie?" }],
        },
        {
          type: "branch",
          dot: "objection",
          title: "Ile to kosztuje?",
          content: [
            {
              type: "text",
              speaker: "you",
              html: "W większości przypadków jest to 300-500 zł za przygotowanie strony i niewielki koszt miesięczny za utrzymanie i opiekę. Najpierw chciałbym jednak pokazać przygotowany koncept i sprawdzić, czy w ogóle odpowiadałby taki kierunek.",
            },
          ],
        },
        {
          type: "branch",
          dot: "objection",
          title: "Muszę to przemyśleć",
          content: [{ type: "text", speaker: "you", html: `Jasne, rozumiem. Mogę tylko zapytać, co konkretnie ${g("chciałby Pan", "chciałaby Pani")} przemyśleć?` }],
        },
      ],
    },
    {
      phase: 3,
      phaseClass: "phase-3",
      title: "Closer",
      content: [
        { type: "text", speaker: "you", html: `Super, w takim razie kiedy byłoby ${g("Panu", "Pani")} wygodnie?` },
        {
          type: "text",
          speaker: "you",
          html: "Świetnie. To w <em>[data]</em> wyślę link na ten numer o <em>[godzina]</em>, wystarczy kliknąć i wszystko się samo otworzy. Do usłyszenia!",
        },
      ],
    },
    {
      phase: 4,
      phaseClass: "phase-4",
      title: "Call Back",
      content: [
        {
          type: "text",
          speaker: "you",
          html: `Dzień dobry, tu <em>[Twoje imię]</em>, rozmawialiśmy jakiś czas temu o stronie internetowej dla ${company}. Ma ${g("Pan", "Pani")} chwilę?`,
        },
        {
          type: "text",
          speaker: "you",
          html: `Chciałem się tylko dowiedzieć, czy temat strony jest dalej aktualny? Jeśli tak, to ${g("miałby Pan", "miałaby Pani")} 5-10 minut w tygodniu, żebym zaprezentował przykładowy koncept?`,
        },
      ],
    },
  ];

  return {
    title: `Cold Call – ${niche?.name || "Scheme rozmowy"}`,
    subtitle: `Scheme rozmowy · Hook oparty na ${p.name}`,
    sections,
    differences: [],
  };
}

module.exports = { buildScript };
