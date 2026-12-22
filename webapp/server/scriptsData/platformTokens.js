const { PLATFORM_TAGS } = require("../constants");
const { cityForms } = require("../cityForms");
const { personOf } = require("../gender");
const { escapeHtml } = require("../text");

// Gramatyczne warianty per platforma, uzywane do podmiany frazy hooka
// w zaleznosci od tagu, ktory lead ma zaznaczony.
const PLATFORM_INFO = {
  instagram: {
    name: "Instagram",
    accusative: "Instagrama",
    onPhrase: "na Instagramie",
    profileNoun: "profil",
    objectionTitle: "Mam Instagrama i mi wystarcza",
  },
  facebook: {
    name: "Facebook",
    accusative: "Facebooka",
    onPhrase: "na Facebooku",
    profileNoun: "profil",
    objectionTitle: "Mam Facebooka i mi wystarcza",
  },
  booksy: {
    name: "Booksy",
    accusative: "Booksy",
    onPhrase: "na Booksy",
    profileNoun: "profil",
    objectionTitle: "Mam Booksy i mi wystarcza",
  },
  youtube: {
    name: "YouTube",
    accusative: "YouTube'a",
    onPhrase: "na YouTube",
    profileNoun: "kanał",
    objectionTitle: "Mam kanał na YouTube i mi wystarcza",
  },
  tiktok: {
    name: "TikTok",
    accusative: "TikToka",
    onPhrase: "na TikToku",
    profileNoun: "profil",
    objectionTitle: "Mam TikToka i mi wystarcza",
  },
  // Lead bez zadnego tagu: wszystkie leady pochodza z Map Google, wiec to jedyne miejsce, o ktorym
  // mozna uczciwie powiedziec "widzialem Was". Wczesniej wchodzil tu Instagram, ktorego firma nie miala.
  google: {
    name: "Google",
    accusative: "Google",
    onPhrase: "w Google",
    profileNoun: "profil",
    objectionTitle: "Mam wizytówkę w Google i mi wystarcza",
  },
};

const DEFAULT_PRIORITY = ["instagram", "facebook", "booksy", "youtube", "tiktok"];

function activeTags(lead) {
  return PLATFORM_TAGS.filter((t) => lead[`tag_${t}`]);
}

// Wybiera tag "glowny" (do hooka) wg priorytetu; bez tagow - wizytowka Google
function pickPrimaryTag(lead, priority = DEFAULT_PRIORITY) {
  const active = activeTags(lead);
  if (active.includes(lead.hook)) return lead.hook; // wybrane guzikiem nad rozmowa
  const found = priority.find((t) => active.includes(t));
  return found || "google";
}

// Gdy lead ma wiecej niz jedna platforme, dorzuca do hooka wzmianke o pozostalych
function otherPlatformsMention(lead, primary) {
  const others = activeTags(lead).filter((t) => t !== primary);
  return others.length ? ` (jesteście też <em>${others.map((t) => PLATFORM_INFO[t].onPhrase).join(" i ")}</em>)` : "";
}

// Wszystko, co w schemacie podstawia sie samo. Na stronie jest niebieskie, w edytorze to klikane
// wstawki (patrz EXPR_TO_TOKEN w scriptSource.js). g("Pana", "Pani") -> forma dla rozmowcy; gdy nie
// wiadomo, kto odbierze, zostaja obie: "Pana/Pani".
function scriptTokens(lead) {
  const primary = pickPrimaryTag(lead);
  const p = PLATFORM_INFO[primary];
  const town = cityForms(lead.city);
  const { gender } = personOf(lead);
  const em = (text, kind = "") => `<em${kind ? ` data-t="${kind}"` : ""}>${escapeHtml(text)}</em>`;
  return {
    primary,
    p,
    company: em(lead.company_name || "nazwa firmy"),
    city: em(town.name),
    cityNear: em(town.near),
    cityFrom: em(town.from),
    cityIn: em(town.in),
    platform: em(p.name, "platform"),
    onPlatform: em(p.onPhrase, "platform"),
    ofPlatform: em(p.accusative, "platform"),
    profile: em(p.profileNoun, "platform"),
    otherPlatforms: otherPlatformsMention(lead, primary),
    g: (m, k) => em(gender === "m" ? m : gender === "k" ? k : `${m}/${k}`, "gender"),
  };
}

module.exports = { PLATFORM_INFO, pickPrimaryTag, activeTags, otherPlatformsMention, scriptTokens };
