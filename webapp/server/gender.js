// Pan czy Pani? Zgadujemy tylko wtedy, gdy to widac: imie obok nazwiska w nazwie firmy albo imie
// wlasciciela od scrapera. Samo imie w nazwie ("Salon Beata") to podpowiedz, nie pewnosc.
const { stripDiacritics } = require("./text");

const list = (s) => new Set(s.trim().split(/\s+/));
const FEMALE = list(`
  ada adela adriana agata agnieszka aldona aleksandra alicja alina amelia anastazja andzelika aneta angelika ania anita anna
  antonina asia barbara basia beata bernadetta blanka bogumila bogusia boguslawa bozena celina czeslawa dagmara danuta daria
  diana dominika dorota edyta ela eliza elwira elzbieta emilia ewa ewelina felicja gabriela genowefa gosia grazyna halina hanna
  helena honorata ilona irena irmina iwona iza izabela izabella jadwiga jagoda janina joanna jola jolanta jowita judyta julia
  julita justyna kaja kamila karina karolina kasia katarzyna kinga klaudia klara kornelia krystyna laura lena lidia liliana lucja
  lucyna ludwika magda magdalena maja malgorzata malwina marcelina maria marianna mariola marlena marta martyna marzena
  marzanna michalina milena miroslawa monika nadia natalia natasza nikola nikoletta nina ola oksana olena olga oliwia
  patrycja paula paulina pola regina renata roksana rozalia ruta sabina sandra sara sylwia stanislawa stefania sonia svitlana tamara
  teresa tetiana urszula ula wanda weronika wieslawa wiktoria wioleta violetta wioletta yuliia zaneta zofia zosia zuzanna zdzislawa
  aga gabi iryna natalya nataliia kateryna viktoriia`);
const MALE = list(`
  adam adrian albert aleksander aleksy alan andrzej antoni arkadiusz arek artur bartek bartlomiej bartosz blazej bogdan boguslaw
  cezary czeslaw damian daniel dariusz darek dawid denis dominik edward emil eryk eugeniusz fabian filip franciszek gabriel gerard
  grzegorz grzesiek henryk hubert ignacy igor ireneusz jacek jakub jan janusz jaroslaw jarek jerzy jozef julian juliusz kacper kajetan kamil
  karol kazimierz konrad kornel krystian krzysiek krzysztof kuba lech leon leszek lucjan ludwik lukasz maciej maciek maksymilian
  marcel marcin marek marian mariusz mateusz michal mieczyslaw mikolaj miroslaw mirek nikodem norbert olaf oleksandr oliwier oskar patryk
  pawel piotr przemyslaw przemek radoslaw radek rafal remigiusz robert roman ryszard sebastian serhii slawomir slawek stanislaw stefan
  szymon tadeusz tomasz tomek tymoteusz tytus waldemar walenty wieslaw wiktor witold wladyslaw wlodzimierz wojciech wojtek zbigniew
  zbyszek zdzislaw zenon zygmunt`);
// slowa z nazw firm, ktore stoja obok imienia, a nazwiskiem nie sa
const NOT_SURNAME = /^(salon|studio|hair|style|styl|stylist|beauty|beautiful|nails?|nail|barber|shop|spa|day|make|makeup|up|art|artist|gabinet|zaklad|centrum|instytut|akademia|atelier|academy|fryzj|kosmet|paznok|masaz|fizjo|foto|photo|fotogr|film|design|brows?|lash|lashes|skin|body|care|clinic|klinika|med|medyc|lekarz|lekarsk|dent|stomat|damsk|mesk|dzieci|uslug|firma|pracownia|sklep|by|and|the|for|you|look|new|line|pro|professional|estet|uroda|urody|piekn|manicure|pedicure|styliz|makijaz|permanent|przedluz|rzes|brwi|wlos|group|team|house|room|bar|time|concept|solarium|sp|zoo|oraz|przy|restaur|pizz|cafe|kawiar)/;

const tokens = (s) => String(s || "").match(/\p{L}+/gu) || [];
const plain = (s) => stripDiacritics(s).toLowerCase();
const cap = (s) => s[0].toUpperCase() + s.slice(1).toLowerCase();

function firstName(word) {
  const w = plain(word);
  if (FEMALE.has(w)) return "k";
  if (MALE.has(w)) return "m";
  // "Gabinet Anny Nowak", "Studio Moniki Zmyślonej"
  if (/[yi]$/.test(w) && (FEMALE.has(`${w.slice(0, -1)}a`) || FEMALE.has(`${w}a`))) return "k";
  return "";
}

// -> { gender: "k" | "m" | "", name, sure }
function detectGender(text, city = "") {
  const words = tokens(text);
  const town = new Set(tokens(city).map(plain));
  const hits = words.map((w, i) => ({ w, i, g: firstName(w) })).filter((h) => h.g && /^\p{Lu}/u.test(h.w));
  if (!hits.length || new Set(hits.map((h) => h.g)).size > 1) return { gender: "", name: "", sure: false };
  const surname = (w) => w && /^\p{Lu}\p{L}{2,}/u.test(w) && !firstName(w) && !NOT_SURNAME.test(plain(w)) && !town.has(plain(w));
  for (const h of hits) {
    const s = [words[h.i + 1], words[h.i - 1]].find(surname);
    if (!s) continue;
    if ((h.g === "m" && /(sk|ck|dzk)a$/.test(plain(s))) || (h.g === "k" && /(sk|ck|dzk)i$/.test(plain(s)))) continue; // nie pasuja do siebie
    return { gender: h.g, name: `${cap(h.w)} ${cap(s)}`, sure: true };
  }
  return { gender: hits[0].g, name: cap(hits[0].w), sure: false };
}

const OWNER_NOTE = /Właściciel(?:ka)?: ([^|]+)/;

// Kto odbierze: reczny wybor > wlasciciel od scrapera > nazwa firmy.
// gender "" = mowimy "Pan/Pani"; hint = podpowiedz, gdy cos widac, ale bez pewnosci
function personOf(lead) {
  const owner = OWNER_NOTE.exec(lead.research_notes || "")?.[1].trim() || "";
  const fromOwner = detectGender(owner);
  const fromName = detectGender(lead.company_name, lead.city);
  const best = fromOwner.gender ? { ...fromOwner, sure: true, name: owner } : fromName;
  if (["k", "m", "?"].includes(lead.gender)) return { gender: lead.gender === "?" ? "" : lead.gender, manual: true, name: best.name };
  return { gender: best.sure ? best.gender : "", manual: false, name: best.name };
}

module.exports = { detectGender, personOf };
