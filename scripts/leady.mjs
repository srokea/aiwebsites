#!/usr/bin/env node
/**
 * Leady dla jednej branży i okolicy: Google Maps + firmy, które są tylko na Booksy, Facebooku albo
 * Instagramie. Każdy profil jest porównywany z wizytówką (numer, nazwa, ulica, miasto), a wynik to
 * plik CSV gotowy do wgrania w Cold Call.
 *
 *   node scripts/leady.mjs zbierz "fryzjerzy" --miasta "Rozprza, Sulejów" [--slowa "fryzjer, barber"] [--promien 12]
 *   node scripts/leady.mjs zbierz "lekarze" --miasta "łódzkie" --ile 200     całe województwo, po trochu z każdego miasta
 *   node scripts/leady.mjs profile <folder>     szuka i sprawdza profile oraz strony www
 *   node scripts/leady.mjs pytania <folder>     paczki niejasnych firm dla agentów lead-sprawdzacz
 *   node scripts/leady.mjs gotowe <folder>      ocena 1-6 i plik import.csv
 *   node scripts/leady.mjs podglad <folder> <link> [link…]   (dla agenta) co jest na profilu + zrzut ekranu
 *
 * Folder powstaje w leads/robocze/ (poza gitem: repo jest publiczne, a tu są numery i nazwiska).
 * Przerwany krok uruchom jeszcze raz, zacznie od miejsca, w którym stanął.
 * Tylko publiczne strony, bez logowania, małą skalą. Nie uruchamiaj kilku naraz.
 */
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');

// slowa = czego szukamy w Mapach (kilka, bo małe firmy siedzą pod różnymi hasłami); kat = pasujące
// kategorie Google; booksy = dział na Booksy. Branża spoza listy: szuka samej nazwy, bez filtra.
export const BRANZE = {
  fryzjerzy: { slowa: ['fryzjer', 'salon fryzjerski', 'barber'], kat: /fryzj|barber|urod|pięk|włos/i, booksy: ['fryzjer', 'barber-shop'] },
  kosmetyczki: { slowa: ['kosmetyczka', 'kosmetologia', 'stylizacja paznokci', 'brwi i rzęsy'], kat: /kosmet|paznok|manicure|urod|pięk|spa|rzęs|brwi|skór|depil|estetycz/i, booksy: ['salon-kosmetyczny', 'paznokcie', 'brwi-i-rzesy'] },
  masaze: { slowa: ['masaż', 'gabinet masażu', 'masażysta'], kat: /masaż|spa|fizjo|rehab|odnow/i, booksy: ['masaz'] },
  dietetycy: { slowa: ['dietetyk', 'poradnia dietetyczna'], kat: /diet|żywie/i, booksy: [] },
  trenerzy: { slowa: ['trener personalny', 'studio treningu personalnego'], kat: /trener|siłown|fitness|sport/i, booksy: ['trening-i-dieta'] },
  korepetytorzy: { slowa: ['korepetycje', 'szkoła językowa'], kat: /korepet|szkoł|naucz|edukac|język/i, booksy: [] },
  eventy: { slowa: ['dj na wesele', 'organizacja imprez', 'fotobudka'], kat: /dj|event|impre|wesel|ślub|rozryw|fotobud/i, booksy: [] },
  detailing: { slowa: ['auto detailing', 'myjnia ręczna', 'auto spa'], kat: /detail|myjni|samoch|auto/i, booksy: [] },
  fotografowie: { slowa: ['fotograf', 'studio fotograficzne', 'fotograf ślubny'], kat: /fotogr|studio|zdjęć/i, booksy: [] },
  stomatolodzy: { slowa: ['stomatolog', 'dentysta'], kat: /stomat|dent|ortod/i, booksy: [] },
  lekarze: {
    slowa: ['lekarz prywatny gabinet', 'ginekolog', 'dermatolog', 'ortopeda', 'kardiolog', 'okulista', 'laryngolog', 'psychiatra', 'endokrynolog', 'neurolog', 'urolog', 'pediatra'],
    kat: /lekarz|lekarsk|medycz|medycyn|klinik|poradni|przychod|chirurg|ortoped|internist|pediatr|psychiatr|okulist|(?<!kosmet|stomat|psych)olog/i, nie: /szpital|aptek|weteryn|laborator/i, booksy: [],
  },
  fizjoterapeuci: { slowa: ['fizjoterapeuta', 'gabinet rehabilitacji', 'osteopata'], kat: /fizjo|rehab|osteopat|masaż/i, booksy: [] },
  psycholodzy: { slowa: ['psycholog', 'psychoterapeuta'], kat: /psycho/i, booksy: [] },
  weterynarze: { slowa: ['weterynarz', 'gabinet weterynaryjny'], kat: /weteryn/i, booksy: [] },
  mechanicy: { slowa: ['mechanik samochodowy', 'warsztat samochodowy', 'wulkanizacja'], kat: /warsztat|mechanik|samoch|auto|opon|wulkan/i, booksy: [] },
  restauracje: { slowa: ['restauracja', 'pizzeria', 'bistro'], kat: /restaur|pizz|bistro|kuchni|bar|jedzen/i, booksy: [] },
};

// Województwo zamiast listy miast: największe miejscowości, od największej
const WOJEWODZTWA = {
  dolnoslaskie: 'Wrocław, Wałbrzych, Legnica, Jelenia Góra, Lubin, Głogów, Świdnica, Bolesławiec, Oleśnica, Oława, Dzierżoniów, Zgorzelec, Bielawa, Kłodzko, Polkowice, Świebodzice',
  'kujawsko-pomorskie': 'Bydgoszcz, Toruń, Włocławek, Grudziądz, Inowrocław, Brodnica, Świecie, Chełmno, Nakło nad Notecią, Rypin, Solec Kujawski, Lipno, Chełmża, Żnin, Tuchola',
  lubelskie: 'Lublin, Zamość, Chełm, Biała Podlaska, Puławy, Świdnik, Kraśnik, Łuków, Biłgoraj, Lubartów, Łęczna, Tomaszów Lubelski, Krasnystaw, Hrubieszów, Dęblin',
  lubuskie: 'Zielona Góra, Gorzów Wielkopolski, Nowa Sól, Żary, Żagań, Świebodzin, Międzyrzecz, Kostrzyn nad Odrą, Słubice, Sulechów, Gubin, Lubsko, Wschowa',
  lodzkie: 'Łódź, Piotrków Trybunalski, Pabianice, Tomaszów Mazowiecki, Bełchatów, Zgierz, Skierniewice, Radomsko, Kutno, Sieradz, Zduńska Wola, Łowicz, Wieluń, Aleksandrów Łódzki, Ozorków, Opoczno, Łask, Rawa Mazowiecka, Głowno, Koluszki, Łęczyca, Brzeziny, Wieruszów, Pajęczno, Poddębice',
  malopolskie: 'Kraków, Tarnów, Nowy Sącz, Oświęcim, Chrzanów, Olkusz, Nowy Targ, Bochnia, Gorlice, Zakopane, Skawina, Andrychów, Wieliczka, Trzebinia, Kęty, Wadowice, Myślenice, Limanowa',
  mazowieckie: 'Warszawa, Radom, Płock, Siedlce, Pruszków, Legionowo, Ostrołęka, Piaseczno, Otwock, Ciechanów, Żyrardów, Mińsk Mazowiecki, Wołomin, Sochaczew, Ząbki, Mława, Grodzisk Mazowiecki, Marki, Nowy Dwór Mazowiecki, Wyszków, Płońsk, Grójec',
  opolskie: 'Opole, Kędzierzyn-Koźle, Nysa, Brzeg, Kluczbork, Prudnik, Strzelce Opolskie, Krapkowice, Namysłów, Głuchołazy, Głubczyce, Zdzieszowice, Olesno',
  podkarpackie: 'Rzeszów, Przemyśl, Stalowa Wola, Mielec, Tarnobrzeg, Krosno, Dębica, Jarosław, Sanok, Jasło, Łańcut, Ropczyce, Przeworsk, Nisko, Leżajsk',
  podlaskie: 'Białystok, Suwałki, Łomża, Augustów, Bielsk Podlaski, Zambrów, Grajewo, Hajnówka, Sokółka, Łapy, Siemiatycze, Wysokie Mazowieckie, Mońki',
  pomorskie: 'Gdańsk, Gdynia, Słupsk, Tczew, Wejherowo, Rumia, Starogard Gdański, Chojnice, Kwidzyn, Malbork, Sopot, Lębork, Pruszcz Gdański, Reda, Kościerzyna, Bytów, Kartuzy',
  slaskie: 'Katowice, Częstochowa, Sosnowiec, Gliwice, Zabrze, Bielsko-Biała, Bytom, Rybnik, Ruda Śląska, Tychy, Dąbrowa Górnicza, Chorzów, Jaworzno, Jastrzębie-Zdrój, Mysłowice, Żory, Racibórz, Tarnowskie Góry, Będzin, Zawiercie, Cieszyn',
  swietokrzyskie: 'Kielce, Ostrowiec Świętokrzyski, Starachowice, Skarżysko-Kamienna, Sandomierz, Końskie, Busko-Zdrój, Jędrzejów, Staszów, Pińczów, Włoszczowa, Suchedniów',
  'warminsko-mazurskie': 'Olsztyn, Elbląg, Ełk, Iława, Ostróda, Giżycko, Kętrzyn, Szczytno, Bartoszyce, Mrągowo, Działdowo, Pisz, Braniewo, Lidzbark Warmiński, Olecko',
  wielkopolskie: 'Poznań, Kalisz, Konin, Piła, Ostrów Wielkopolski, Gniezno, Leszno, Swarzędz, Luboń, Śrem, Września, Krotoszyn, Turek, Jarocin, Wągrowiec, Kościan, Środa Wielkopolska, Koło, Rawicz, Gostyń',
  zachodniopomorskie: 'Szczecin, Koszalin, Stargard, Kołobrzeg, Świnoujście, Szczecinek, Police, Wałcz, Białogard, Goleniów, Gryfino, Nowogard, Gryfice, Choszczno, Świdwin',
};
export const places = (names) => names.flatMap((n) => WOJEWODZTWA[plain(n).replace(/^(woj\S*|cale)\s+/, '')]?.split(', ') || [n]);

// ---------- porównywanie (czyste funkcje, testy w leady.test.mjs) ----------
export const plain = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
export const phone9 = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
export const phonesIn = (text) => [...new Set((String(text).match(/(?<![\d/_-])(?:\+?48[\s-]?)?(?:\d{3}[\s-]?\d{3}[\s-]?\d{3}|\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2})(?![\d/_])/g) || []).map(phone9).filter(Boolean))];
const GENERIC = new Set(words('salon salony studio gabinet zaklad centrum fryzjer fryzjerski fryzjerskie fryzjerstwo fryzur barber barbershop shop damski meski damsko kosmetyczny kosmetyczna kosmetyka kosmetologia kosmetologii kosmetolog estetyczna estetyczny beauty hair nails nail paznokci paznokcie stylizacja stylistka urody i w z na do the by of masaz masazu fotograf fotografia foto photo studio pl spa instytut academy akademia firma uslugi uslugowy oraz lekarz lekarski lekarska lekarskie lek med dr hab specjalista specjalistyczny specjalistyczna prywatny prywatna praktyka przychodnia poradnia klinika medyczne medyczny ginekolog dermatolog ortopeda kardiolog okulista laryngolog psychiatra endokrynolog neurolog urolog pediatra fizjoterapia rehabilitacja psycholog'));
// odmiana nazw miejsc: "Rozprza" / "w Rozprzy", "Piotrków" / "Piotrkowie"
const stem = (w) => (w.length > 5 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w);
// ale nie Sulejówek, gdy szukamy Sulejowa, ani nazwisko Sulej
export const mentions = (text, place) => {
  const w = words(place)[0];
  return !!w && words(text).some((x) => x.startsWith(stem(w)) && x.replace(/\d+$/, '').length >= w.length - 1 && !(x.startsWith(w) && /^(ek|k[aiou]?|kiem)$/.test(x.slice(w.length))));
};

const ownWords = (name, city) => [...new Set(words(name))].filter((w) => w.length > 1 && !GENERIC.has(w) && !/^(fryzj|kosmet|barber|paznok|masaz|fotogr)/.test(w) && !words(city).some((c) => w.startsWith(stem(c))));
// miejscowość, którą profil sam podaje: Facebook "Salon X, Sosnowiec. 446 obserwatorów", Booksy na końcu adresu
export function profileTown(p) {
  if (p.typ === 'booksy') return p.link.split('_').pop().replace(/-/g, ' ');
  return p.typ === 'facebook' ? /, ([^,.()]+?)(?:\s*\([^)]*\)| gmina)?\.\s+\d[\d\s\u00a0,.]*(?:tys\.?\s*)?obserwator/.exec(p.opis || '')?.[1] || '' : '';
}

// 0..1: ile charakterystycznych słów nazwy jest w tytule lub adresie profilu; null = nazwa jest zbyt ogólna
export function nameMatch(name, city, profile) {
  const own = ownWords(name, city);
  if (!own.length) return null;
  const hay = words(profile);
  const glued = hay.join('');
  return own.filter((w) => hay.includes(w) || (w.length > 3 && (glued.includes(w) || hay.some((h) => h.length > 5 && h.startsWith(stem(w)))))).length / own.length;
}

// Czy ten profil należy do tej firmy. dowody = krótkie powody, które potem widać w notatce leada.
export function judge(firm, p) {
  const text = `${p.tytul} ${p.opis} ${p.tekst || ''}`;
  const town = profileTown(p);
  const phones = phonesIn(text);
  const mine = phone9(firm.telefon);
  const name = nameMatch(firm.nazwa, firm.miasto, `${p.tytul} ${decodeURIComponent(p.link).replace(/^https?:\/\/[^/]+/, '')}`);
  const city = town ? mentions(town, firm.miasto) : mentions(text, firm.miasto);
  const street = /(\p{L}{3,})\s+(\d+)/u.exec((firm.adres || '').split(',')[0]);
  const sameStreet = !!street && words(text).some((w, i, all) => w.startsWith(stem(plain(street[1]))) && all.slice(i + 1, i + 4).includes(street[2]));
  const dowody = [];
  if (mine && phones.includes(mine)) dowody.push('numer');
  if (name >= 0.6) dowody.push('nazwa');
  if (sameStreet) dowody.push('adres');
  if (city) dowody.push('miasto');
  if (p.zrodlo !== 'szukanie') dowody.push(p.zrodlo === 'google' ? 'link z Google' : 'link z ich strony');
  const has = (x) => dowody.includes(x);
  const linked = has('link z Google') || has('link z ich strony');
  // sama nazwa to za mało: "Salon Beata" jest w każdym mieście, a imię i nazwisko ma też prywatne konto
  const trade = words(`${p.tytul} ${p.opis}`).some((w) => w.length > 3 && GENERIC.has(w));
  const full = name === 1 && ownWords(firm.nazwa, firm.miasto).length > 1;
  const otherPhone = !!mine && phones.length > 0 && !has('numer');
  let wynik = 'odrzucony';
  if (has('numer') || (linked && (has('nazwa') || has('miasto') || has('link z Google'))) || (has('nazwa') && has('adres')) || (full && city && trade && !otherPhone)) wynik = 'potwierdzony';
  else if (!linked && (/ jest na Facebooku\. Dołącz/.test(p.opis) || (town && !city))) wynik = 'odrzucony'; // prywatne konto albo inne miasto
  else if (linked || (has('nazwa') && has('miasto')) || (full && trade) || (name === null && has('miasto') && !otherPhone) || (name > 0 && has('adres'))) wynik = 'niepewny';
  return { wynik, dowody, numery: phones.slice(0, 3) };
}

// Ocena 1-6 według znaczeń z tabelki Cold Call: 6 = ma działającą stronę, 5 = ma Booksy, 1-4 = jak bardzo
// żyje w internecie bez strony (4 = dzwonić najpierw). 0 stawia tylko człowiek.
export function score(f) {
  const own = (t) => f.profile.find((p) => p.typ === t && p.wynik === 'potwierdzony');
  const op = Number(f.opinie) || 0;
  const social = [own('instagram'), own('facebook')].filter(Boolean);
  const fans = Math.max(0, ...social.map((p) => p.obserwujacy || 0));
  const list = [op ? `opinie w Google: ${op}${f.ocena ? ` (średnia ${f.ocena})` : ''}` : 'bez opinii w Google', ...social.map((p) => `${p.typ === 'instagram' ? 'Instagram' : 'Facebook'}${p.obserwujacy ? ` (obserwuje ${p.obserwujacy})` : ''}`)].join(', ');
  if (f.www_stan === 'dziala') return { ocena: 6, powod: `Ma własną stronę${f.www_uwagi?.length ? `, ale ${f.www_uwagi.join(', ')}` : ''}. ${list}` };
  const dead = f.www_stan === 'nie_dziala' ? ' Strona z wizytówki nie działa, dobry powód do telefonu.' : '';
  const free = f.bez_wlasciciela ? ' Nikt nie przejął wizytówki Google.' : '';
  const say = (ocena, why) => ({ ocena, powod: `${why}: ${list}.${dead}${free}` });
  if (own('booksy')) return say(5, 'Ma Booksy, nie ma strony');
  const strong = (op >= 40 ? 2 : op >= 12 ? 1 : 0) + (fans >= 1000 ? 2 : fans >= 250 ? 1 : 0) + (social.length === 2 ? 1 : 0);
  if (social.length && strong >= 2) return say(4, 'Aktywna firma bez strony');
  if (social.length || op >= 40) return say(3, 'Coś działa, ale nie mają strony');
  if (op >= 5) return say(2, 'Tylko wizytówka Google');
  return say(1, 'Prawie nie ma ich w internecie');
}

// Znaczek w tabelce: claude = żółty, niepewne = szare kółko, '' = nic (nie było czego porównać)
export function checkState(f) {
  if (f.profile.some((p) => p.wynik === 'niepewny')) return 'niepewne';
  if (f.profile.some((p) => p.wynik === 'potwierdzony') || f.www_numer || f.szukal_agent) return 'claude';
  return '';
}

export function sameFirm(a, b) {
  if (a.fid && a.fid === b.fid) return true;
  if (phone9(a.telefon) && phone9(a.telefon) === phone9(b.telefon)) return true;
  if (a.fid && b.fid) return false;
  return !!nameMatch(a.nazwa, a.miasto, b.nazwa) && nameMatch(a.nazwa, a.miasto, b.nazwa) === 1 && plain(a.miasto) === plain(b.miasto);
}

export function profileType(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|pl-pl|web|l)\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  if (host === 'facebook.com' || host === 'fb.com') return !path || /^\/(sharer|share|plugins|tr|dialog|policies|privacy|help|login|events|hashtag|watch|groups|photos?|story\.php|reel|marketplace|legal|permalink\.php|search)(\/|\.php|$)/i.test(path) ? null : 'facebook';
  if (host === 'instagram.com') return !path || /^\/(p|reels?|explore|accounts|stories|legal|popular|direct|tv)(\/|$)/i.test(path) ? null : 'instagram';
  if (host.endsWith('booksy.com')) return /\/\d+_[^/]+/.test(path) && !/\/s\//.test(path) ? 'booksy' : null;
  if (host === 'youtube.com') return /^\/(@|c\/|channel\/|user\/)/i.test(path) ? 'youtube' : null;
  if (host === 'tiktok.com') return /^\/@[^/]+$/.test(path) ? 'tiktok' : null;
  return null;
}
// link do posta albo filmu -> link do samego profilu, bez śledzenia
export function profileUrl(raw) {
  const t = profileType(raw);
  if (!t) return null;
  const u = new URL(raw);
  const parts = u.pathname.split('/').filter(Boolean);
  if (t === 'instagram') return `https://www.instagram.com/${parts[0].toLowerCase()}/`;
  if (t === 'facebook') {
    if (/profile\.php/i.test(u.pathname)) return u.searchParams.get('id') ? `https://www.facebook.com/profile.php?id=${u.searchParams.get('id')}` : null;
    if (parts[0] === 'pages') return /\d{6,}$/.exec(parts.at(-1)) ? `https://www.facebook.com/${/\d{6,}$/.exec(parts.at(-1))[0]}/` : null;
    return `https://www.facebook.com/${(parts[0] === 'people' ? parts.slice(0, 3) : parts[0] === 'p' ? parts.slice(0, 2) : parts.slice(0, 1)).join('/')}/`;
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

export function toCsv(firms) {
  const link = (f, t) => f.profile.find((p) => p.typ === t && p.wynik === 'potwierdzony')?.link || '';
  const rows = firms.map((f) => {
    const { ocena, powod } = score(f);
    const sure = f.profile.filter((p) => p.wynik === 'potwierdzony').map((p) => `${p.typ}: ${p.dowody.join(', ')}`);
    const maybe = f.profile.filter((p) => p.wynik === 'niepewny' && !link(f, p.typ)).map((p) => p.link);
    return {
      'Firma': f.nazwa, 'Miasto': f.miasto, 'Telefon': phone9(f.telefon).replace(/(\d{3})(?=\d)/g, '$1 '), 'Jakość': ocena,
      'Czy mają własną stronę?': f.www_stan === 'dziala' ? 'Tak' : link(f, 'booksy') ? 'Booksy' : 'Nie',
      'Instagram': link(f, 'instagram'), 'Facebook': link(f, 'facebook'), 'Booksy': link(f, 'booksy'), 'YouTube': link(f, 'youtube'), 'TikTok': link(f, 'tiktok'),
      'Godzina otwarcia': f.otwarcie || '', 'Godzina zamknięcia': f.zamkniecie || '',
      'Sprawdzone': checkState(f), 'Płeć': f.plec || '',
      'Notatki scrapera': [powod, f.wlasciciel && `Właściciel: ${f.wlasciciel}`, sure.length && `Zgadza się: ${sure.join('; ')}`, maybe.length && `Może ich, sprawdź: ${maybe.join(' ')}`, f.uwagi, f.zrodlo !== 'google' && `Nie ma ich w Mapach Google, znalezieni przez ${f.zrodlo}`].filter(Boolean).join(' | '),
      'Strona WWW': f.www_stan === 'dziala' ? f.www : '', 'maps_url': f.maps_url || '',
    };
  });
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const cols = Object.keys(rows[0] || { Firma: '' });
  return '\uFEFF' + [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

// ---------- przeglądarka ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const opt = (name, def = '') => { const i = args.indexOf(`--${name}`); return i > 0 && args[i + 1] ? args[i + 1] : def; };
const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

function findChrome() {
  const env = process.env;
  const found = [env.PUPPETEER_EXECUTABLE_PATH, `${env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`, `${env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`, `${env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
  if (!found) throw new Error('Nie znalazłem Chrome. Ustaw PUPPETEER_EXECUTABLE_PATH.');
  return found;
}
async function withBrowser(fn) {
  const browser = await puppeteer.launch({ executablePath: findChrome(), headless: !args.includes('--okno'), protocolTimeout: 40000, args: ['--lang=pl-PL', '--disable-gpu'] });
  // z "HeadlessChrome" w nazwie Google oddaje okrojone Mapy, bez liczby opinii
  const ua = (await browser.userAgent()).replace('HeadlessChrome', 'Chrome');
  const tab = async () => {
    const p = await browser.newPage();
    await p.setUserAgent(ua);
    await p.setViewport({ width: 1300, height: 900 });
    await p.setExtraHTTPHeaders({ 'Accept-Language': 'pl-PL,pl;q=0.9' });
    return p;
  };
  try { return await fn(tab); } finally { await browser.close(); }
}
// n kart naraz; błąd jednej pozycji nie zatrzymuje reszty
async function pool(items, n, tab, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    const p = await tab();
    while (next < items.length) {
      const item = items[next++];
      try { await work(p, item); } catch (e) { console.error(`  ! ${item.nazwa || item}: ${e.message.split('\n')[0]}`); }
    }
    await p.close();
  }));
}

const file = (dir, name) => join(dir, name);
const load = (dir) => JSON.parse(readFileSync(file(dir, 'firmy.json'), 'utf8'));
const save = (dir, d) => writeFileSync(file(dir, 'firmy.json'), JSON.stringify(d, null, 1));

async function goMaps(p, url) {
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (!p.url().includes('consent.google.')) return;
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}), p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /odrzuć wszystko|reject all/i.test(b.textContent))?.click())]);
}

// ---------- krok 1: zbierz ----------
async function mapsSearch(p, query, cap = Infinity) {
  await goMaps(p, `https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=pl`);
  await p.waitForSelector('div[role="feed"], button[data-item-id]', { timeout: 20000 }).catch(() => {});
  if (p.url().includes('/maps/place/')) return [{ nazwa: await p.$eval('h1', (h) => h.textContent), url: p.url() }]; // jeden wynik otwiera się od razu
  let before = -1, still = 0;
  for (let i = 0; i < 60 && still < 5; i++) {
    const { n, end } = await p.evaluate(() => {
      const feed = document.querySelector('div[role="feed"]');
      feed?.scrollBy(0, feed.scrollHeight);
      return { n: document.querySelectorAll('a.hfpxzc').length, end: /koniec listy|end of the list/i.test(feed?.textContent || '') };
    });
    if (end || n >= cap) break;
    still = n === before ? still + 1 : 0;
    before = n;
    await sleep(700);
  }
  return (await p.$$eval('a.hfpxzc', (as) => as.map((a) => ({ nazwa: a.getAttribute('aria-label') || '', url: a.href })))).slice(0, cap);
}

const place = (url) => { const at = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(url); return { fid: /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/.exec(url)?.[1] || '', lat: at ? +at[1] : null, lng: at ? +at[2] : null }; };

async function mapsDetails(p, f) {
  await goMaps(p, f.maps_url);
  await p.waitForSelector('button[data-item-id]', { timeout: 12000 }).catch(() => {});
  await sleep(700);
  const d = await p.evaluate(() => {
    const label = (id) => document.querySelector(`[data-item-id="${id}"]`)?.getAttribute('aria-label') || '';
    const all = [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label'));
    return {
      nazwa: document.querySelector('h1')?.textContent || '',
      kategoria: document.querySelector('button[jsaction*="category"]')?.textContent || '',
      telefon: document.querySelector('[data-item-id^="phone:tel:"]')?.getAttribute('data-item-id').slice(10) || '',
      www: document.querySelector('a[data-item-id="authority"]')?.href || '',
      adres: label('address').replace(/^[^:]*:\s*/, '').trim(),
      opinie: (all.find((a) => /^[\d\s\u00a0\u202f]+\s*opini/i.test(a)) || '').replace(/\D/g, ''),
      ocena: (document.querySelector('div.F7nice span[aria-hidden]')?.textContent || '').trim().replace(',', '.'),
      bez_wlasciciela: !!document.querySelector('[data-item-id="merchant"]'),
      zamkniete: /Zamknięte na stałe|Tymczasowo zamknięte/i.exec(document.querySelector('div[role="main"]')?.innerText || '')?.[0] || '',
      godziny: all.filter((a) => /^(poniedziałek|wtorek|środa|czwartek|piątek)/i.test(a)).join(' ; ') || [...document.querySelectorAll('table tr')].map((r) => r.innerText).filter((t) => /^(poniedziałek|wtorek|środa|czwartek|piątek)/i.test(t)).join(' ; '),
      zdjecie: document.querySelector('button[jsaction*="heroHeaderImage"] img')?.src || '',
    };
  });
  const { godziny, nazwa, ...rest } = d;
  Object.assign(f, rest, nazwa ? { nazwa: nazwa.trim() } : {}, hours(godziny));
  f.miasto = /\d{2}-\d{3}\s+([^,]+)/.exec(d.adres)?.[1].trim() || f.miasto || '';
  f.szczegoly = true;
}
// najczęstsze godziny z dni roboczych
export function hours(text) {
  const count = {};
  for (const [, a, b, c, d] of String(text).matchAll(/(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/g)) { const k = `${a.padStart(2, '0')}:${b}|${c.padStart(2, '0')}:${d}`; count[k] = (count[k] || 0) + 1; }
  const best = Object.entries(count).sort((x, y) => y[1] - x[1])[0]?.[0].split('|');
  return best ? { otwarcie: best[0], zamkniecie: best[1] } : {};
}
const km = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));

// Dwie wyszukiwarki na zmianę i bez pośpiechu, żeby żadna się nie obraziła
let turn = 0;
async function webSearch(p, q) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = turn++ % 2 ? `https://html.duckduckgo.com/html/?kl=pl-pl&q=${encodeURIComponent(q)}` : `https://search.brave.com/search?country=pl&q=${encodeURIComponent(q)}`;
    const links = await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }).then(() => sleep(1400)).then(() => p.$$eval('a[href]', (as) => as.map((a) => { try { return new URL(a.href).searchParams.get('uddg') || a.href; } catch { return ''; } }))).catch(() => []);
    if (links.filter((l) => /^https?:/.test(l) && !/duckduckgo|brave\.com/.test(l)).length) return [...new Set(links)];
    await sleep(2500);
  }
  return null; // nie "brak wyników", tylko "nie udało się zapytać"
}

// środek miejscowości: Google przy rzadkim haśle dokłada firmy nawet z drugiego końca województwa
async function townCenter(p, miasto) {
  await goMaps(p, `https://www.google.com/maps/place/${encodeURIComponent(`${miasto}, Polska`)}?hl=pl`);
  await p.waitForFunction(() => /@-?[\d.]+,-?[\d.]+/.test(location.href), { timeout: 10000 }).catch(() => {});
  const m = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(p.url()) || /@(-?[\d.]+),(-?[\d.]+)/.exec(p.url());
  return m ? { lat: +m[1], lng: +m[2] } : null;
}

async function collect() {
  const nisza = args[1];
  const miasta = places(list(opt('miasta')));
  const ile = Number(opt('ile', '0'));
  // przy limicie bierzemy po trochu z każdego miasta (z zapasem na odsiew), a nie wszystko z największego
  const cap = ile ? Math.max(5, Math.ceil((ile * 1.6) / miasta.length)) : Infinity;
  // liczą się tylko firmy, do których warto dzwonić: z numerem i bez własnej strony
  const callable = (f) => phone9(f.telefon) && !f.zamkniete && !ownSite(f.www) && !wrongTrade(f);
  const missing = () => ile * 1.1 - data.firmy.filter(callable).length;
  const wrongTrade = (f) => b.kat && f.kategoria && ((b.nie || /zwierz/i).test(`${f.kategoria} ${f.nazwa}`) || (!b.kat.test(f.kategoria) && !slowa.some((w) => mentions(f.nazwa, w))));
  if (!nisza || nisza.startsWith('--') || !miasta.length) throw new Error('Podaj branżę i miasta: zbierz "fryzjerzy" --miasta "Rozprza, Sulejów"');
  const b = BRANZE[plain(nisza)] || { slowa: [nisza], kat: null, booksy: [] };
  const slowa = opt('slowa') ? list(opt('slowa')) : b.slowa;
  const promien = Number(opt('promien', '12'));
  const slug = plain(`${nisza}-${list(opt('miasta'))[0]}${list(opt('miasta')).length > 1 ? `-i-${list(opt('miasta')).length - 1}` : ''}`).replace(/[^a-z0-9]+/g, '-');
  const dir = resolve(opt('folder', join(ROOT, 'leads', 'robocze', `${slug}-${new Date().toISOString().slice(0, 10)}`)));
  mkdirSync(join(dir, 'obrazy'), { recursive: true });
  const data = existsSync(file(dir, 'firmy.json')) ? load(dir) : { nisza, miasta, slowa, zrobione: [], firmy: [], odrzucone: [] };
  const known = (f) => data.firmy.find((x) => sameFirm(x, f)) || data.odrzucone.find((x) => sameFirm(x, f));

  await withBrowser(async (tab) => {
    const p = await tab();
    const waiting = () => data.firmy.filter((f) => f.zrodlo === 'google' && !f.szczegoly);
    const details = async () => {
      const todo = waiting();
      let n = 0;
      await pool(todo, 3, tab, async (page, f) => { await mapsDetails(page, f); if (++n % 10 === 0) { save(dir, data); console.log(`  wizytówki: ${n}/${todo.length}`); } });
      save(dir, data);
    };
    const queries = ile ? slowa.flatMap((s) => miasta.map((m) => [s, m])) : miasta.flatMap((m) => slowa.map((s) => [s, m]));
    for (const [slowo, miasto] of queries) {
      if (ile && waiting().length >= missing()) { await details(); if (missing() <= 0) break; }
      const q = `${slowo} ${miasto}`;
      const key = ile ? `${q} (do ${cap})` : q;
      if (data.zrobione.includes(key)) continue;
      data.centra ||= {};
      const center = (data.centra[miasto] ||= await townCenter(p, miasto));
      const found = await mapsSearch(p, q, cap);
      let fresh = 0;
      let far = 0;
      for (const r of found) {
        const f = { ...place(r.url), nazwa: r.nazwa, miasto: '', telefon: '', maps_url: r.url, zrodlo: 'google', profile: [] };
        if (f.fid ? data.firmy.some((x) => x.fid === f.fid) : known(f)) continue;
        if (center && f.lat && km(center, f) > promien) { far++; continue; }
        data.firmy.push(f);
        fresh++;
      }
      if (found.length) data.zrobione.push(key);
      save(dir, data);
      console.log(`${q}: ${found.length} w Mapach, ${fresh} nowych${far ? `, ${far} za daleko` : ''}`);
    }
    await p.close();

    await details();

    // firmy, których nie ma w Mapach: listy Booksy i publiczne profile
    const s = await tab();
    for (const miasto of ile ? [] : miasta) { // przy limicie wystarczą Mapy
      const key = `sieć ${miasto}`;
      if (data.zrobione.includes(key)) continue;
      const links = new Set();
      let ok = false;
      for (const q of [...b.booksy.map((d) => `booksy ${d.replace(/-/g, ' ')} ${miasto}`), `${slowa[0]} ${miasto} facebook`, `${slowa[0]} ${miasto} instagram`]) {
        const r = await webSearch(s, q);
        ok ||= !!r;
        for (const l of r || []) {
          if (/booksy\.com\/pl-pl\/s\/[^/]+\/\d+_/.test(l) && mentions(l.split('_').pop(), miasto)) links.add(l.split('?')[0]);
          else if (profileUrl(l)) links.add(profileUrl(l));
        }
      }
      for (const l of [...links].filter((x) => /\/s\//.test(x))) {
        await s.goto(l, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
        await sleep(2500);
        for (const x of await s.$$eval('a[href]', (as) => as.map((a) => a.href)).catch(() => [])) if (profileType(x) === 'booksy' && mentions(x.split('_').pop().split('#')[0], miasto)) links.add(profileUrl(x));
        links.delete(l);
      }
      let extra = 0;
      for (const l of links) {
        const pr = await readProfile(s, { link: l, typ: profileType(l), zrodlo: 'szukanie' }, dir, 'x');
        if (!pr.dostepny) continue;
        const text = `${pr.tytul} ${pr.opis} ${pr.tekst}`;
        const f = { fid: '', nazwa: pr.nazwa, miasto, telefon: phonesIn(text)[0] || '', adres: '', maps_url: '', zrodlo: pr.typ, szczegoly: true, profile: [], opinie: '', ocena: '' };
        if (!f.nazwa || !mentions(text, miasto) || !slowa.some((w) => mentions(text, w))) continue; // brak numeru: agent może go jeszcze znaleźć
        const same = known(f);
        if (same) { if (!same.profile?.some((x) => x.link === l)) (same.kandydaci ||= []).push(l); continue; }
        f.kandydaci = [l];
        data.firmy.push(f);
        extra++;
      }
      if (ok) data.zrobione.push(key);
      save(dir, data);
      console.log(`${miasto}: ${extra} firm spoza Map (Booksy, Facebook, Instagram)`);
    }
  });

  // odsiew: zamknięte, inna branża, za daleko, powtórki
  const centers = miasta.map((m) => data.centra?.[m]).filter(Boolean);
  const keep = [];
  for (const f of data.firmy) {
    const inTown = miasta.some((m) => plain(f.miasto) === plain(m));
    const twin = keep.find((x) => sameFirm(x, f));
    const why = f.zamkniete || (wrongTrade(f) ? `inna branża: ${f.kategoria}` : '') ||
      (!inTown && f.lat && centers.length && !centers.some((c) => km(c, f) <= promien) ? `za daleko: ${f.miasto}` : '') || (twin ? `powtórka: ${twin.nazwa}` : '');
    if (twin) for (const k of f.kandydaci || []) (twin.kandydaci ||= []).push(k);
    if (why) data.odrzucone.push({ ...f, powod: why }); else keep.push(f);
  }
  // numery zostają przy firmach także po dołożeniu miejscowości, bo decyzje agentów się do nich odwołują
  let last = Math.max(0, ...keep.map((f) => f.id || 0));
  data.firmy = keep.map((f) => ({ ...f, id: f.id || ++last }));
  save(dir, data);
  console.log(`\nZostało ${keep.length} firm (${keep.filter((f) => phone9(f.telefon)).length} z numerem, ${keep.filter(callable).length} z numerem i bez strony), odsiane ${data.odrzucone.length}.\nFolder: ${dir}`);
}

// ---------- krok 2: profile i strony ----------
// "446 obserwatorów", "1,2 tys. obserwatorów", "Obserwujący: 1 234"
export function followers(text) {
  const m = /Obserwujący:\s*(\d[\d\s\u00a0.,]*(?:tys|mln)?)|(\d[\d\s\u00a0.,]*(?:tys\.?)?)\s*obserwator/i.exec(text || '');
  const s = (m?.[1] || m?.[2] || '').replace(/[\s\u00a0]/g, '').replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.');
  return Math.round((parseFloat(s) || 0) * (/tys/i.test(s) ? 1000 : /mln/i.test(s) ? 1e6 : 1));
}
async function readProfile(p, pr, dir, id) {
  await p.goto(pr.link, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
  await sleep(1800);
  const d = await p.evaluate(() => {
    const og = (k) => document.querySelector(`meta[property="og:${k}"]`)?.content || '';
    const h1 = document.querySelector('h1')?.textContent || '';
    return { url: location.href, tytul: og('title') || document.title, opis: og('description'), obraz: og('image'), h1, tekst: document.body.innerText.replace(/\s+/g, ' ').slice(0, 6000) };
  }).catch(() => null);
  const out = { ...pr, dostepny: !!d && !/\/(accounts\/login|login)/.test(d.url) && !!(d.opis || d.obraz) };
  if (!out.dostepny) return { ...out, tytul: '', opis: '', tekst: '' };
  const tytul = d.tytul.replace(/\s*[|•]\s*(Facebook|Zdjęcia i filmy|Instagram).*$/i, '').trim();
  const fans = followers(d.opis);
  Object.assign(out, { tytul, opis: d.opis.slice(0, 500), tekst: d.tekst, obserwujacy: fans,
    nazwa: (pr.typ === 'booksy' ? d.h1 || tytul.split(' - ')[0] : tytul.split(/\s+[|(]/)[0]).trim() });
  if (d.obraz && pr.typ !== 'booksy') out.obraz = await image(d.obraz, dir, `${id}-${pr.typ}`);
  return out;
}
async function image(url, dir, name) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok || !/image/.test(r.headers.get('content-type') || '')) return '';
    const path = file(dir, `obrazy/${name}.jpg`);
    writeFileSync(path, Buffer.from(await r.arrayBuffer()));
    return path;
  } catch { return ''; }
}

export const NOT_OWN = /(^|\.)(orly\w*|fixly|pkt|aleo|gowork|cylex\S*|znajdzfachowca|treatwell|yelp|mp|polki|rejestr\w*|kliniki|medfinder|business|g|whatsapp|facebook|instagram|booksy|youtube|tiktok|google|fresha|znanylekarz|panoramafirm|oferteo|olx|allegro|linktr|moment|versum|bio)\./i; // katalogi i profile, nie własna strona
const ownSite = (www) => { try { return !!www && !NOT_OWN.test(new URL(www).hostname); } catch { return false; } };
async function readSite(p, f) {
  const links = [];
  if (!ownSite(f.www)) { f.www_stan = 'brak'; return f.www ? [f.www] : links; }
  let res = null;
  for (let i = 0; i < 2 && !res; i++) res = await p.goto(f.www, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  await sleep(1200);
  const d = await p.evaluate(() => ({ url: location.href, tekst: document.body.innerText, linki: [...document.querySelectorAll('a[href]')].map((a) => a.href), mobile: !!document.querySelector('meta[name=viewport]') })).catch(() => null);
  const code = res?.status() || 0;
  // 403/429 = strona żyje, tylko nie wpuszcza automatu
  const parked = /domena (jest )?(na sprzedaż|została zarejestrowana|wygasła)|domain (is )?for sale|strona w budowie|under construction/i.test(d?.tekst.slice(0, 1500) || '');
  const alive = [401, 403, 429, 503].includes(code) || (code > 0 && code < 400 && (d?.tekst.trim().length || 0) > 80);
  f.www_stan = alive && !parked ? 'dziala' : 'nie_dziala';
  if (f.www_stan === 'dziala' && d) {
    f.www_numer = !!phone9(f.telefon) && (phonesIn(d.tekst).includes(phone9(f.telefon)) || d.linki.some((l) => /^tel:/.test(l) && phone9(l) === phone9(f.telefon)));
    const year = Math.max(0, ...[...d.tekst.matchAll(/(?:©|copyright)[^\d]{0,20}((?:20)\d{2})/gi)].map((m) => +m[1]));
    f.www_uwagi = [!d.mobile && 'nie jest zrobiona pod telefon', d.url.startsWith('http:') && 'bez kłódki (https)', year && year < new Date().getFullYear() - 4 && `nieruszana od ${year}`].filter(Boolean);
    links.push(...d.linki);
  }
  return links;
}

async function profiles(dir) {
  const data = load(dir);
  const todo = data.firmy.filter((f) => !f.sprawdzona);
  const foreign = [];
  const blocked = {}; // serwis, który zaczął odsyłać do logowania, zostawiamy w spokoju
  let n = 0;
  await withBrowser(async (tab) => {
    const s = await tab(); // jedna karta do wyszukiwarek
    let queue = Promise.resolve();
    const ask = (q) => (queue = queue.then(() => webSearch(s, q)));
    await pool(todo, 3, tab, async (p, f) => {
      const cand = new Map();
      const add = (l, zrodlo) => { const u = profileUrl(l); if (u && !cand.has(u)) cand.set(u, { link: u, typ: profileType(u), zrodlo }); };
      const sure = (t) => f.profile.some((x) => x.typ === t && x.wynik === 'potwierdzony');
      const per = {};
      f.profile = [];
      const check = async () => {
        for (const c of cand.values()) {
          if (c.byl || blocked[c.typ] >= 4 || per[c.typ] >= 5 || sure(c.typ)) continue;
          c.byl = true;
          per[c.typ] = (per[c.typ] || 0) + 1;
          const { link, typ, zrodlo } = c;
          if (typ === 'youtube' || typ === 'tiktok') { if (zrodlo === 'strona') f.profile.push({ link, typ, zrodlo, wynik: 'potwierdzony', dowody: ['link z ich strony'] }); continue; }
          const pr = await readProfile(p, { link, typ, zrodlo }, dir, `${f.id}-${per[typ]}`);
          blocked[typ] = pr.dostepny ? 0 : (blocked[typ] || 0) + 1;
          if (!pr.dostepny) { if (zrodlo !== 'szukanie') f.profile.push({ link, typ, zrodlo, wynik: 'niepewny', dowody: [zrodlo === 'google' ? 'link z Google' : 'link z ich strony'], uwaga: 'nie dało się otworzyć' }); continue; }
          const keep = (firm, v) => firm.profile.push({ link, typ, zrodlo, tytul: pr.tytul, opis: pr.opis, obserwujacy: pr.obserwujacy, obraz: pr.obraz || '', ...v });
          const v = judge(f, pr);
          // numer innej firmy z listy: to jej profil, a nie tej
          const owner = v.dowody.includes('numer') ? null : data.firmy.find((x) => x !== f && phone9(x.telefon) && v.numery.includes(phone9(x.telefon)));
          if (owner) { foreign.push(() => { if (!owner.profile.some((x) => x.typ === typ && x.wynik === 'potwierdzony')) { owner.profile = owner.profile.filter((x) => x.typ !== typ); keep(owner, judge(owner, { ...pr, zrodlo: 'szukanie' })); } }); continue; }
          if (v.wynik === 'odrzucony') continue;
          if (!f.telefon && v.wynik === 'potwierdzony' && v.numery[0]) f.telefon = v.numery[0];
          keep(f, v);
        }
      };
      if (f.www) add(f.www, 'google');
      for (const l of await readSite(p, f)) add(l, 'strona');
      for (const l of f.kandydaci || []) add(l, 'szukanie');
      await check();
      const who = `${f.nazwa} ${mentions(f.nazwa, f.miasto) ? '' : f.miasto}`;
      for (const q of [`${who} facebook instagram booksy`, `${who} ${phone9(f.telefon).replace(/(\d{3})(?=\d)/g, '$1 ')}`]) {
        const r = await ask(q);
        f.szukano ||= !!r;
        for (const l of r || []) if (['facebook', 'instagram', 'booksy'].includes(profileType(l))) add(l, 'szukanie');
        await check();
        if (sure('facebook') || sure('instagram') || f.www_stan === 'dziala') break;
      }
      // jeden pewny profil danego serwisu wystarczy, wątpliwe obok niego to zwykle ktoś inny
      f.profile = f.profile.filter((x, i, all) => x.wynik === 'potwierdzony' ? all.findIndex((y) => y.typ === x.typ && y.wynik === 'potwierdzony') === i : !all.some((y) => y.typ === x.typ && y.wynik === 'potwierdzony'));
      if (f.zdjecie && f.profile.some((x) => x.wynik === 'niepewny')) f.obraz_google = await image(f.zdjecie, dir, `${f.id}-google`);
      f.sprawdzona = true;
      if (++n % 5 === 0) { save(dir, data); console.log(`  profile: ${n}/${todo.length}`); }
    });
  });
  for (const move of foreign) move();
  save(dir, data);
  const c = (fn) => data.firmy.filter(fn).length;
  console.log(`Pewne profile: ${c((f) => f.profile.some((p) => p.wynik === 'potwierdzony'))}, niepewne: ${c((f) => checkState(f) === 'niepewne')}, bez żadnego: ${c((f) => !f.profile.length)}, strony działają: ${c((f) => f.www_stan === 'dziala')}, nie działają: ${c((f) => f.www_stan === 'nie_dziala')}`);
  for (const [t, k] of Object.entries(blocked)) if (k >= 4) console.log(`Uwaga: ${t} przestał pokazywać profile bez logowania. Resztę sprawdzi agent albo powtórz za parę godzin.`);
}

// ---------- krok 3: pytania dla agentów ----------
function questions(dir) {
  const data = load(dir);
  const ask = data.firmy.filter((f) => !f.szukal_agent && (checkState(f) !== 'claude'));
  const size = Number(opt('paczka', '12'));
  const names = [];
  for (let i = 0; i * size < ask.length; i++) {
    const name = `pytania-${i + 1}.json`;
    writeFileSync(file(dir, name), JSON.stringify(ask.slice(i * size, (i + 1) * size).map((f) => ({
      id: f.id, nazwa: f.nazwa, miasto: f.miasto, adres: f.adres, telefon: f.telefon, kategoria: f.kategoria, www: f.www_stan === 'dziala' ? f.www : '', zdjecie_google: f.obraz_google || '',
      profile: f.profile.filter((p) => p.wynik === 'niepewny').map(({ link, tytul, opis, numery, dowody, obraz, uwaga }) => ({ link, tytul, opis: (opis || '').slice(0, 220), numery, dowody, obraz, uwaga })),
    })), null, 1));
    names.push(name);
  }
  console.log(names.length ? `${ask.length} firm do sprawdzenia w ${names.length} paczkach: ${names.join(', ')}` : 'Nie ma czego sprawdzać, skrypt jest pewny wszystkiego.');
}

// Podgląd profilu dla agenta: własna, osobna przeglądarka, więc kilku agentów sobie nie przeszkadza
async function preview(dir) {
  await withBrowser(async (tab) => {
    const p = await tab();
    for (const raw of args.slice(2)) {
      const link = profileUrl(raw) || raw;
      const name = `podglad-${link.replace(/^https?:\/\/(www\.)?/, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`;
      const pr = await readProfile(p, { link, typ: profileType(link) || 'www', zrodlo: 'szukanie' }, dir, name);
      const shot = file(dir, `obrazy/${name}.png`);
      // okna logowania i cookies oraz ich przyciemnienie zasłaniają profil
      await p.evaluate(() => {
        document.querySelectorAll('[role="dialog"], [aria-modal="true"]').forEach((e) => e.remove());
        for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (getComputedStyle(e).position === 'fixed' && r.width > innerWidth * 0.9 && r.height > innerHeight * 0.9) e.remove(); }
      }).catch(() => {});
      await p.screenshot({ path: shot }).catch(() => {});
      const text = `${pr.tytul} ${pr.opis} ${pr.tekst}`;
      console.log(JSON.stringify({ link, dostepny: pr.dostepny, tytul: pr.tytul, opis: pr.opis, miejscowosc: profileTown(pr), obserwujacy: pr.obserwujacy, numery: phonesIn(text).slice(0, 4), tekst: (pr.tekst || '').slice(0, 900), logo: pr.obraz || '', zrzut: shot }, null, 1));
    }
  });
}

// ---------- krok 4: wynik ----------
export function applyDecisions(firms, decisions) {
  const out = [];
  for (const d of decisions) {
    // salon, na który agent trafił przy okazji, a którego nie ma na liście
    if (d.nowa) {
      const typ = profileType(d.link);
      const f = { id: `n${firms.length}`, fid: '', nazwa: String(d.nowa).slice(0, 80), miasto: String(d.miasto || ''), telefon: phone9(d.telefon), opinie: '', ocena: '', maps_url: '', zrodlo: typ || 'sieć', szukal_agent: true };
      f.profile = typ ? [{ link: profileUrl(d.link), typ, zrodlo: 'agent', wynik: 'potwierdzony', dowody: ['własny profil firmy'], obserwujacy: Number(d.obserwujacy) || 0 }] : [];
      if (f.telefon && f.miasto && !firms.some((x) => sameFirm(x, f))) firms.push(f);
      continue;
    }
    const f = firms.find((x) => x.id === d.id);
    if (!f) continue;
    f.szukal_agent = true;
    for (const x of d.profile || []) {
      const link = profileUrl(x.link);
      if (!link) continue;
      const cur = f.profile.find((p) => p.link === link);
      const wynik = { nasz: 'potwierdzony', nie_wiem: 'niepewny' }[x.decyzja];
      if (!wynik) { f.profile = f.profile.filter((p) => p !== cur); continue; }
      const why = String(x.dlaczego || 'sprawdził Claude').slice(0, 120);
      if (cur) Object.assign(cur, { wynik, dowody: [why] });
      else f.profile.push({ link, typ: profileType(link), zrodlo: 'agent', wynik, dowody: [why], obserwujacy: Number(x.obserwujacy) || 0 });
    }
    if (phone9(d.telefon) && !phone9(f.telefon)) f.telefon = phone9(d.telefon);
    if (d.wlasciciel) f.wlasciciel = String(d.wlasciciel).slice(0, 60);
    if (['k', 'm'].includes(d.plec)) f.plec = d.plec;
    if (d.uwagi) f.uwagi = String(d.uwagi).slice(0, 200);
    if (d.odrzuc) out.push({ ...f, powod: String(d.odrzuc).slice(0, 120) });
  }
  return { firmy: firms.filter((f) => !out.some((o) => o.id === f.id)), odrzucone: out };
}

function finish(dir) {
  const data = load(dir);
  const decisions = readdirSync(dir).filter((n) => /^decyzje-\d+\.json$/.test(n)).flatMap((n) => JSON.parse(readFileSync(file(dir, n), 'utf8')));
  const { firmy, odrzucone } = applyDecisions(data.firmy, decisions);
  const ready = firmy.filter((f) => phone9(f.telefon)).sort((a, b) => ORDER.indexOf(score(a).ocena) - ORDER.indexOf(score(b).ocena) || (Number(b.opinie) || 0) - (Number(a.opinie) || 0));
  const noPhone = firmy.filter((f) => !phone9(f.telefon));
  writeFileSync(file(dir, 'import.csv'), toCsv(ready));
  writeFileSync(file(dir, 'odrzucone.csv'), '\uFEFFfirma,miasto,powod,link\n' + [...data.odrzucone, ...odrzucone, ...noPhone.map((f) => ({ ...f, powod: 'brak numeru telefonu' }))].map((f) => [f.nazwa, f.miasto, f.powod, f.maps_url || f.profile?.[0]?.link || ''].map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n'));
  const count = (fn) => { const c = {}; for (const f of ready) { const k = fn(f); c[k] = (c[k] || 0) + 1; } return Object.entries(c).sort().map(([k, v]) => `${k || 'bez znaczka'}: ${v}`).join(', '); };
  console.log(`Gotowe: ${ready.length} leadów. Bez numeru: ${noPhone.length}, odsiane: ${data.odrzucone.length + odrzucone.length} (odrzucone.csv)\nOceny: ${count((f) => score(f).ocena)}\nZnaczki: ${count(checkState)}\nPlik do wgrania: ${file(dir, 'import.csv')}`);
}
const ORDER = [4, 3, 5, 2, 1, 6]; // kolejność w pliku: najpierw ci, do których warto dzwonić

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = args[1] && resolve(args[1]);
  const steps = { zbierz: collect, profile: () => profiles(dir), pytania: () => questions(dir), gotowe: () => finish(dir), podglad: () => preview(dir) };
  if (!steps[args[0]] || !args[1]) { console.error('Użycie: node scripts/leady.mjs zbierz|profile|pytania|gotowe|podglad … (opis na górze pliku)'); process.exit(1); }
  Promise.resolve().then(steps[args[0]]).catch((e) => { console.error(e.message); process.exit(1); });
}
