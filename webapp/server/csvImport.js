const { INTERESTED_OPTIONS, PLATFORM_TAGS } = require("./constants");
const { stripDiacritics } = require("./text");

function normalize(str) {
  return stripDiacritics(str).replace(/[^a-z0-9]/g, "");
}

// Uwaga: kolejnosc aliasow ma znaczenie przy dopasowaniu "zawiera sie w" (patrz buildHeaderMap) -
// dluzsze/bardziej specyficzne aliasy powinny wygrywac z krotszymi.
const FIELD_ALIASES = {
  company_name: ["nazwafirmy", "nazwa", "firma", "company", "companyname", "businessname", "nazwabiznesu", "salon"],
  city: ["miasto", "city", "miejscowosc"],
  phone: ["telefon", "phone", "numer", "nrtelefonu", "tel", "numertelefonu"],
  quality: ["jakosc", "quality", "ocena"],
  // kolumny surowego pliku ze scripts/leady.mjs - laduja w notatkach z researchu
  reviews_count: ["liczbaopinii", "opinie"],
  maps_url: ["mapsurl", "googlemaps"],
  has_social: [
    "czymajawlasnastrone",
    "czymawlasnastrone",
    "czymajastrone",
    "majawlasnastrone",
    "majastrone",
    "czymajasocial",
    "majasocial",
    "hassocial",
  ],
  website_url: ["url", "strona", "website", "link", "stronainternetowa", "socialurl", "profil", "www"],
  answered: ["odebral", "odebrala", "answered", "odebrano"],
  interested: ["zainteresowany", "zainteresowana", "interested"],
  caller: ["ktodzwonil", "caller", "dzwonil", "ktodzwonila"],
  reminder: ["reminder", "przypomnienie"],
  // kto sprawdzil profile: "claude" / "niepewne" (scraper) albo "ręcznie" (eksport z aplikacji)
  social_check: ["sprawdzone"],
  gender: ["plec"],
  callback_when: ["kiedyoddzwonic", "kiedyzadzwonic", "kiedydzwonic", "callbackwhen", "oddzwonic"],
  google_term: ["termingooglemeet", "termingoogle", "googleterm", "terminspotkania"],
  notes: ["notatki", "notes", "uwagi", "notatkimoj", "notatkimoje"],
  // godziny otwarcia (#11) - "godzinaotwarcia" musi byc przed krotszym "otwarcie",
  // bo dopasowanie "naglowek zawiera alias" bierze najdluzszy pasujacy alias
  open_time: ["godzinaotwarcia", "godzinyotwarcia", "otwarcie", "otwiera", "opentime", "open"],
  close_time: ["godzinazamkniecia", "godzinyzamkniecia", "zamkniecie", "zamyka", "closetime", "close"],
};

// "9", "9:00", "09.00" -> "09:00"; cokolwiek innego -> "" (nie zgadujemy)
const TIME_ROW = /^(\d{1,2})[:.]?(\d{2})?$/;

function normalizeTime(raw) {
  const m = String(raw).trim().match(TIME_ROW);
  if (!m) return "";
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const TRUTHY = new Set(["tak", "yes", "y", "true", "1", "x", "v"]);

function truthy(val) {
  return TRUTHY.has(normalize(val));
}

// Scraper wpisuje w kolumny Facebook/Instagram/Booksy LINK do profilu, a arkusze "Tak" - jedno i
// drugie znaczy, ze firma tam jest. Bez tego caly surowy plik importowal sie bez social mediow.
const PROFILE_LINK = /^(https?:\/\/|www\.|@)|\.(com|pl|be)(\/|$)/i;
const TAG_NOTE_LABEL = { instagram: "IG", facebook: "FB", booksy: "Booksy", youtube: "YT", tiktok: "TT" };

function normalizeInterested(raw) {
  const n = normalize(raw);
  if (!n) return null;
  const found = INTERESTED_OPTIONS.find((o) => normalize(o.label) === n || o.value === n);
  return found ? found.value : null;
}

function normalizeCaller(raw, callerNames) {
  const n = normalize(raw);
  if (!n) return null;
  const found = callerNames.find((c) => normalize(c) === n);
  return found || null;
}

// Buduje mape: nazwa naglowka z pliku CSV -> pole w naszej bazie.
// Naglowki od scraperow/arkuszy bywaja niejednorodne (np. "Jakość biznesu (1-5)" zamiast "Jakość",
// "Termin Google Meet (w)" zamiast "Termin Google") - wiec dopasowanie idzie w dwoch przebiegach:
// najpierw dokladne rownosci, a jesli nic nie pasuje - dopasowanie "naglowek zawiera alias" (biorac
// najdluzszy pasujacy alias, zeby uniknac kolizji z krotkimi/ogolnymi aliasami).
function buildHeaderMap(headers) {
  const map = {};
  for (const header of headers) {
    const n = normalize(header);
    if (!n) continue;

    const exactTag = PLATFORM_TAGS.find((t) => n === t);
    if (exactTag) {
      map[header] = { type: "tag", tag: exactTag };
      continue;
    }

    const exactFieldEntry = Object.entries(FIELD_ALIASES).find(([, aliases]) => aliases.includes(n));
    if (exactFieldEntry) {
      map[header] = { type: "field", field: exactFieldEntry[0] };
      continue;
    }

    // fallback: najdluzszy alias/tag ktory jest podciagiem znormalizowanego naglowka
    let best = null; // { len, type, field|tag }
    for (const t of PLATFORM_TAGS) {
      if (n.includes(t) && (!best || t.length > best.len)) best = { len: t.length, type: "tag", tag: t };
    }
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      for (const alias of aliases) {
        if (alias.length >= 4 && n.includes(alias) && (!best || alias.length > best.len)) {
          best = { len: alias.length, type: "field", field };
        }
      }
    }
    if (best) map[header] = best.type === "tag" ? { type: "tag", tag: best.tag } : { type: "field", field: best.field };
  }
  return map;
}

// rows: tablica obiektow z papaparse (header:true) -> pierwszy wiersz pliku traktowany jako naglowki
// callerNames: zywa lista kont (patrz server/callers.js) - przekazywana z zewnatrz, zeby ten
// modul zostal czysta funkcja bez zaleznosci od bazy
function mapRowsToLeads(rows, callerNames) {
  if (!rows.length) return [];
  const headers = Object.keys(rows[0]);
  const headerMap = buildHeaderMap(headers);
  // "ocena" to w plikach scrapera gwiazdki z Google (4.9), a nie nasza jakosc leada 0-6
  const hasQualityColumn = headers.some((h) => ["jakosc", "quality"].includes(normalize(h)));

  return rows
    .filter((row) => Object.values(row).some((v) => String(v || "").trim() !== ""))
    .map((row) => {
      const lead = {
        company_name: "",
        city: "",
        phone: "",
        quality: "",
        has_social: "",
        website_url: "",
        tag_instagram: 0,
        tag_facebook: 0,
        tag_booksy: 0,
        tag_youtube: 0,
        tag_tiktok: 0,
        answered: "",
        interested: "nieruszone",
        caller: "",
        reminder: "",
        callback_when: "",
        google_term: "",
        open_time: "",
        close_time: "",
        notes: "",
        research_notes: "",
        social_check: "",
        social_verified: 0,
        gender: "",
      };

      const extraNotes = [];
      const research = [];

      for (const [header, raw] of Object.entries(row)) {
        const mapping = headerMap[header];
        const value = raw == null ? "" : String(raw).trim();
        if (!mapping || value === "") continue;

        if (mapping.type === "tag") {
          const isLink = PROFILE_LINK.test(value);
          lead[`tag_${mapping.tag}`] = truthy(value) || isLink ? 1 : 0;
          if (isLink) research.push(`${TAG_NOTE_LABEL[mapping.tag]}: ${value}`);
          continue;
        }

        switch (mapping.field) {
          case "quality":
            if (/^[0-6]$/.test(value) && !(hasQualityColumn && normalize(header) === "ocena")) lead.quality = value;
            else research.push(`${normalize(header) === "ocena" ? "Ocena Google" : "Jakość (import)"}: ${value}`);
            break;
          case "reviews_count":
            research.push(`Opinii: ${value}`);
            break;
          case "gender":
            if (["k", "m"].includes(normalize(value))) lead.gender = normalize(value);
            break;
          case "social_check":
            if (normalize(value) === "recznie") lead.social_verified = 1;
            else if (["claude", "niepewne"].includes(normalize(value))) lead.social_check = normalize(value);
            break;
          case "maps_url":
            research.push(`Maps: ${value}`);
            break;
          case "answered":
            // Tylko Tak/Nie sa poprawne. Cokolwiek innego znaczy, ze kolumny w pliku sie
            // rozjechaly - takiej wartosci NIE wpuszczamy do bazy (psulaby statystyki),
            // laduje w notatkach do recznego sprawdzenia.
            if (truthy(value)) lead.answered = "Tak";
            else if (/^(nie|no|n)$/i.test(value)) lead.answered = "Nie";
            else extraNotes.push(`Odebrał? (import): ${value}`);
            break;
          case "has_social": {
            // scraper czasem wpisuje tu "Booksy" zamiast Tak/Nie, gdy firma nie ma strony
            // ale ma widoczna obecnosc na Booksy - w takim wypadku od razu zaznaczamy tag
            if (normalize(value) === "booksy") {
              lead.tag_booksy = 1;
              lead.has_social = "Booksy";
            } else if (truthy(value)) {
              lead.has_social = "Tak";
            } else if (/^(nie|no|n)$/i.test(value)) {
              lead.has_social = "Nie";
            } else {
              extraNotes.push(`Czy mają stronę? (import): ${value}`);
            }
            break;
          }
          case "interested": {
            const norm = normalizeInterested(value);
            if (norm) lead.interested = norm;
            else extraNotes.push(`Zainteresowany (import): ${value}`);
            break;
          }
          case "caller": {
            const norm = normalizeCaller(value, callerNames);
            if (norm) lead.caller = norm;
            else extraNotes.push(`Kto dzwonil (import): ${value}`);
            break;
          }
          case "notes":
            // notatki scrapera trzymamy osobno (research_notes) - kolumna "Notatki" w UI
            // ma zostac pusta do recznego uzytku zespolu (patrz tez detectTagsAndUrl ponizej)
            research.unshift(value);
            break;
          case "open_time":
          case "close_time":
            // arkusze zapisuja godziny roznie ("9", "9:00", "09.00") - do bazy wpuszczamy
            // tylko znormalizowane "HH:MM", reszta idzie do notatek zamiast smiecic w kolumnie
            {
              const time = normalizeTime(value);
              if (time) lead[mapping.field] = time;
              else extraNotes.push(`Godziny (import): ${value}`);
            }
            break;
          default:
            lead[mapping.field] = value;
        }
      }

      lead.research_notes = research.join(" | ");
      if (extraNotes.length) {
        lead.notes = [lead.notes, ...extraNotes].filter(Boolean).join(" | ");
      }
      if (!lead.company_name) {
        // fallback: pierwsza niepusta kolumna jako nazwa, jesli nie rozpoznano naglowka
        const firstVal = Object.values(row).find((v) => String(v || "").trim() !== "");
        lead.company_name = firstVal ? String(firstVal).trim() : "Bez nazwy";
      }

      detectTagsAndUrlFromNotes(lead);

      return lead;
    });
}

// Link do profilu w notatkach jest dowodem silniejszym niz slowa obok ("brak strony www FB: https://...")
const PROFILE_URL_PATTERNS = {
  instagram: /instagram\.com\/[^\s/|)"]/i,
  facebook: /(facebook|fb)\.com\/(?!sharer|plugins|tr\b|dialog)[^\s/|)"]/i,
  booksy: /booksy\.com\/[^\s|)"]/i,
  youtube: /(youtube\.com|youtu\.be)\/(?!embed)[^\s/|)"]/i,
  tiktok: /tiktok\.com\/@/i,
};
const NOTE_TAG_PATTERNS = {
  instagram: /\b(ig|instagram)\b/i,
  facebook: /\b(fb|facebook)\b/i,
  booksy: /\bbooksy\b/i,
  youtube: /\b(yt|youtube)\b/i,
  tiktok: /\b(tt|tiktok)\b/i,
};
const URL_PATTERN = /https?:\/\/[^\s")]+/gi;
const BARE_DOMAIN_PATTERN = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:pl|com|eu|net|org))\b/i;
// dopasowuje tez subdomeny regionalne (np. pl-pl.facebook.com, m.facebook.com), nie tylko www.
const PLATFORM_DOMAIN_BLACKLIST = /(^|\.)(facebook|instagram|booksy|youtube|google|tiktok|maps|fresha)\./i;

function isPlatformUrl(url) {
  try {
    return PLATFORM_DOMAIN_BLACKLIST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
// Przeczenie moze stac zarowno przed nazwa platformy ("brak FB", "nie potwierdzono IG"),
// jak i po niej ("IG nie potwierdzony", "FB nie znaleziony") - sprawdzamy oba kierunki,
// ale tylko w obrebie tej samej frazy (do najblizszego przecinka/kropki).
const NEGATION_BEFORE = /(brak|bez|nie)\s+[^.,;]*$/i;
const NEGATION_AFTER = /\bnie\b/i;

function isNegatedMention(text, index, matchLength) {
  if (NEGATION_BEFORE.test(text.slice(0, index))) return true;
  const clauseAfter = text.slice(index + matchLength).match(/^[^.,;]*/)[0];
  return NEGATION_AFTER.test(clauseAfter);
}

// Dociaga sygnaly z surowych notatek scrapera: jesli w tekscie pada "IG"/"FB"/"Booksy"/"YouTube"
// (i nie jest to zaprzeczone), zaznacza odpowiedni tag (bez nadpisywania juz ustawionych); jesli w
// tekscie jest link/domena, uzupelnia website_url (zeby nazwa firmy w tabeli byla klikalna), o ile
// nie zostal juz podany wprost.
function detectTagsAndUrlFromNotes(lead) {
  const text = lead.research_notes || "";
  if (!text) return;

  for (const [tag, pattern] of Object.entries(NOTE_TAG_PATTERNS)) {
    if (lead[`tag_${tag}`]) continue;
    if (PROFILE_URL_PATTERNS[tag].test(text)) {
      lead[`tag_${tag}`] = 1;
      continue;
    }
    const match = pattern.exec(text);
    if (match && !isNegatedMention(text, match.index, match[0].length)) lead[`tag_${tag}`] = 1;
  }

  if (!lead.website_url) {
    // moze byc kilka linkow w notatkach (np. "Maps: ... FB: ...") - bierzemy pierwszy, ktory
    // NIE jest linkiem do platformy (Maps/FB/IG/Booksy/YT/TikTok/Fresha), zamiast slepo
    // pierwszego z brzegu - inaczej link do Google Maps (ktory zawsze jest w notatkach z
    // maps_url) nadpisywalby website_url nawet firmom bez wlasnej strony
    const urls = text.match(URL_PATTERN) || [];
    const realUrl = urls.find((u) => !isPlatformUrl(u));
    if (realUrl) {
      lead.website_url = realUrl.replace(/[.,;]+$/, "");
    } else {
      const bare = text.match(BARE_DOMAIN_PATTERN);
      if (bare && !PLATFORM_DOMAIN_BLACKLIST.test(bare[1])) lead.website_url = `https://${bare[1]}`;
    }
  }
}

module.exports = { PROFILE_URL_PATTERNS, mapRowsToLeads, buildHeaderMap, normalize, detectTagsAndUrlFromNotes };
