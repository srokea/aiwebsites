// Buduje js/menu.json (menu strony, zamówień i zasiewu bazy). Uruchom: node narzedzia/menu.mjs
// Ceny pizz: z PDF „na wynos i dowóz” (19.09.2026). Przy 11 pizzach obecna strona klienta podaje co innego,
// ale w PDF 50 cm to równo dwa razy 32 cm, a na stronie są literówki (np. Amigo 32 cm tańsze niż 26 cm).
// Pizze z salami (ucięte w PDF) i reszta karty: ze strony klienta. WSZYSTKO DO POTWIERDZENIA (menu.md).
import { writeFileSync } from 'node:fs';

const zl = (n) => Math.round(n * 100);
const slug = (s) => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pizza = (rows) => rows.map(([name, desc, a, b, c, groups = ['sosy']]) => ({
  id: `p-${slug(name)}`, name, desc,
  sizes: [['26', a], ['32', b], ['50', c]].filter(([, p]) => p).map(([id, p]) => ({ id, label: `${id} cm`, price: zl(p) })),
  groups,
}));
const plain = (prefix, rows) => rows.map(([name, desc, price, groups = [], dine]) => ({
  id: `${prefix}-${slug(name)}`, name, desc, price: zl(price), groups, ...(dine && { dine: true }),
}));

const categories = [
  { id: 'wegetarianskie', name: 'Wegetariańskie', kind: 'pizza', items: pizza([
    ['Serowa', 'ser', 28, 35, 70],
    ['Margherita', 'sos pomidorowy, mozzarella fior di latte, bazylia', 30.5, 37, 74],
    ['Pepe Rosso', 'papryka czerwona, kapary, cebula', 35, 41, 82],
    ['Wegetariańska', 'pieczarki, groszek', 32, 38, 76],
    ['Rucola', 'rukola, grana padano', 37, 43.5, 87],
    ['Torino', 'pieczarki, cebula, oliwki', 34, 40, 80],
    ['Greco', 'pomidory, czarne oliwki, cebula, czosnek, ser Favita', 36.5, 43, 86],
    ['Jarska', 'mieszanka warzywna', 35, 41.5, 83],
    ['Bruschetta', 'rukola, pomidorki koktajlowe', 33, 41, 82],
    ['Tomasso', 'ser pleśniowy, suszone pomidory, czarne oliwki', 37.5, 44, 88],
    ['Quattro Formaggi', 'mozzarella, cheddar, ser pleśniowy, ser wędzony', 39, 46.5, 93],
    ['Trio Formaggi', 'mozzarella, cheddar, gorgonzola, cebulki konserwowe, suszone pomidory', 39, 45.5, 91],
  ]) },
  { id: 'z-boczkiem', name: 'Z boczkiem', kind: 'pizza', items: pizza([
    ['Duńska', 'boczek, pieczarki', 36.5, 43, 86],
    ['Neapolitańska', 'boczek, cebula duszona z ziołami', 37.5, 44, 88],
    ['Wiejska', 'podsmażany boczek i kiełbasa, pieczarki', 39.5, 47, 94],
    ['Po Polsku', 'boczek, pomidory, jajko sadzone, tymianek', 41, 48, 96],
    ['Cztery pory roku', 'każda ćwiartka inna: boczek, szynka, pieczarki, cebula', 36, 42.5, 85],
    ['Carbonara', 'podsmażany boczek i kiełbasa, cebula', 39.5, 46.5, 93],
    ['Pompei', 'boczek, cebula, czosnek', 36.5, 43, 86],
  ]) },
  { id: 'z-szynka', name: 'Z szynką', kind: 'pizza', items: pizza([
    ['Vesuvio', 'szynka', 34, 40, 80],
    ['Prosciutto', 'szynka włoska prosciutto', 41, 48, 96],
    ['Capricciosa', 'szynka, pieczarki', 38, 45, 90],
    ['Hiszpańska', 'szynka, pieczarki, papryka, kukurydza', 41, 48, 96],
    ['Romantica', 'szynka, pieczarki, dodatkowy ser mozzarella', 44, 52, 99],
    ['Tina', 'szynka, pomidory', 37.5, 44, 88],
    ['Extra', 'szynka, kiełbasa i boczek pokrojone w kostkę, korniszon', 39.5, 46.5, 93],
    ['Crudo', 'szynka włoska, rukola, pomidorki koktajlowe', 46, 54, 108],
    ['Bianca', 'szynka włoska, oliwa z oliwek, rukola, parmezan, pomidorki', 47, 55, 110],
    ['Princessa', 'szynka, pieczarki, cebula, pomidory', 37.5, 44, 88],
    ['Pomodoro Secchi', 'szynka, suszone pomidory, oliwki', 41, 48, 96],
    ['Prima', 'szynka, mieszanka warzywna, dodatkowy ser mozzarella', 41, 51, 102],
    ['Hawaii', 'szynka, ananas', 35, 41.5, 83],
    ['La Bella', 'szynka, kabanosy, papryka', 40, 47, 94],
    ['Hawajska', 'szynka, ananas, brzoskwinie, kiwi, bazylia', 37, 43, 86],
  ]) },
  { id: 'z-salami', name: 'Z salami', kind: 'pizza', items: pizza([
    ['Salami', 'salami', 35, 41.5, 83],
    ['Salami Pepperoni', 'pepperoni', 36, 42.5, 85],
    ['Milano', 'salami, papryka', 37.5, 44, 88],
    ['Węgierska', 'salami, pieczarki', 36.5, 43, 86],
    ['Primavera', 'salami, szynka, cebulki konserwowe', 41, 48, 96],
    ['Romana', 'salami, szynka, pieczarki', 40, 47, 94],
    ['Calzone (pieróg)', 'salami, szynka, mieszanka warzywna', 31.5, 36, null],
    ['UFO', 'salami, szynka, boczek, mieszanka warzywna', 44, 52, null],
    ['Piccante', 'salami, papryka pepperoni, tabasco', 41, 48, 96],
    ['Pepperoni', 'kiełbasa pepperoni, pieczarki', 37.5, 44, 88],
    ['Positano', 'salami, suszone pomidory, ser pleśniowy, oliwki', 42, 49, 98],
  ]) },
  { id: 'z-poledwica', name: 'Z polędwicą', kind: 'pizza', items: pizza([
    ['Venezia', 'polędwica, pieczarki, oliwki', 37.5, 44, 88],
    ['Delica', 'polędwica, jajko gotowane, papryka', 37.5, 44, 88],
    ['Belwederska', 'polędwica, pomidory, dodatkowy ser mozzarella', 42.5, 50, 100],
  ]) },
  { id: 'z-ryba', name: 'Z tuńczykiem i owocami morza', short: 'Rybne', kind: 'pizza', items: pizza([
    ['Al Tonno', 'tuńczyk, cebula, majonez', 40, 47, 94],
    ['Morska', 'tuńczyk, pomidory, oliwki', 41, 48, 96],
    ['Amigo', 'tuńczyk, anchois, oliwki', 41, 48, 96],
    ['Marinara', 'krewetki, małże', 41.5, 49, 98],
    ['Frutti di mare', 'krewetki, tuńczyk, małże, anchois', 46, 54, 108],
  ]) },
  { id: 'inne-pizze', name: 'Inne i własna', short: 'Skomponuj sam', kind: 'pizza', items: pizza([
    ['Fantazja', 'skomponuj pizzę sam: wybierz rozmiar, a potem składniki', 28, 35, 70, ['skladniki', 'sosy']],
    ['Po Bolońsku', 'ragout: potrawka z mięsa wołowego z nutą czerwonego wina', 41.5, 49, 98],
    ['Shoarma (pizza)', 'opiekane mięso drobiowe aromatycznie przyprawione', 41, 48, 96],
  ]) },
  { id: 'shoarma', name: 'Shoarma', note: 'Do każdej shoarmy podajemy świeżo wypiekaną bułkę pitę, sosy i zestaw surówek.', items: plain('s', [
    ['Shoarma klasyczna', 'opiekane mięso drobiowe lub wieprzowe, frytki lub ryż', 42.5, ['mieso', 'dodatek']],
    ['Shoarma z warzywami', 'opiekane mięso drobiowe lub wieprzowe z farszem warzywnym, frytki lub ryż', 46.5, ['mieso', 'dodatek']],
    ['Shoarma zapiekana serem', 'opiekane mięso drobiowe lub wieprzowe zapiekane z serem, frytki lub ryż', 48, ['mieso', 'dodatek']],
  ]) },
  { id: 'makarony', name: 'Makarony', items: plain('m', [
    ['Tagliatelle Colorate', 'z kurczakiem i borowikami w sosie śmietanowym', 38.5],
    ['Tagliatelle', 'z łososiem wędzonym lub szynką parmeńską w sosie truflowym', 43.5, ['tagliatelle']],
    ['Tagliatelle w sosie serowym', 'sos z gorgonzoli i parmezanu, brokuły', 38.5],
    ['Spaghetti Aglio e Olio', 'oliwa, ostre papryczki, czosnek, parmezan', 33],
    ['Spaghetti alla Bolognese', '', 41],
    ['Spaghetti alla Carbonara', '', 36],
    ['Penne z pesto szpinakowym', 'groszek, cukinia, parmezan', 37],
    ['Linguine z małżami i krewetkami', 'sos śmietanowy z dodatkiem wina, prażony słonecznik', 44],
  ]) },
  { id: 'salatki', name: 'Sałatki', items: plain('l', [
    ['Sałatka z chorizo i jajkiem poche', 'mix sałat, chorizo, boczek, pomidorki koktajlowe, ogórek kiszony, sos winegret', 32],
    ['Sałatka z burakiem', 'ser Favita, burak, rukola, orzechy', 32],
    ['Sałatka grecka', 'sałata, pomidor, ogórek, papryka, cebula, oliwki, oliwa z oliwek, ser Favita', 35],
    ['Sałatka z rukolą', 'rukola, szynka prosciutto, pomidory, mozzarella, oliwa z oliwek', 36],
    ['Sałatka z tuńczykiem', 'sałata, tuńczyk, papryka, cebulka perłowa, jajko, pomidorki koktajlowe', 36],
    ['Włoska sałatka Cezara', 'mix sałat, podsmażony kurczak, pomidorki koktajlowe, grzanki, sos vinaigrette', 37],
  ]) },
  { id: 'desery', name: 'Desery', note: 'Desery podajemy na miejscu.', items: plain('d', [
    ['Szarlotka', 'na gorąco, z gałką lodów waniliowych', 23, [], true],
    ['Bita śmietana', 'z czekoladą i rodzynkami lub owocami', 13.5, [], true],
    ['Confetti waniliowe', 'lody waniliowe z bezą i polewą czekoladową', 19, [], true],
    ['Confetti orzechowe', 'lody orzechowe z bezą i polewą toffi', 19, [], true],
    ['Confetti straciatella', 'lody straciatella z bezą i polewą karmelową', 19, [], true],
    ['Confetti truskawkowe', 'lody truskawkowe z bezą i polewą owocową', 19, [], true],
    ['Dzień i noc', 'lody czekoladowo-waniliowe z orzechami, rodzynkami, bitą śmietaną i polewą czekoladową', 21.5, [], true],
    ['Melba', 'lody waniliowe z ananasem, brzoskwiniami, bitą śmietaną i rodzynkami', 22, [], true],
    ['Wyborny', 'trio lodowe z ananasem, brzoskwiniami, bitą śmietaną i bakaliami', 24, [], true],
    ['Ambrozja', 'lody waniliowo-truskawkowe z owocami, bitą śmietaną, bakaliami i advocatem', 26, [], true],
  ]) },
];

const by = (a, b, c) => ({ 26: zl(a), 32: zl(b), 50: zl(c) });
const groups = {
  skladniki: { name: 'Składniki', min: 0, max: 10, options: [
    { id: 'ser', name: 'ser', prices: by(7, 8.5, 15) },
    { id: 'tunczyk', name: 'tuńczyk', prices: by(7.5, 8, 14.5) },
    { id: 'wedliny', name: 'wędliny', prices: by(7, 9, 15) },
    { id: 'warzywa-owoce', name: 'warzywa / owoce', prices: by(5, 7, 11.5) },
    { id: 'kukurydza-groszek-cebula', name: 'kukurydza / groszek / cebula', prices: by(4, 5.5, 9) },
    { id: 'szynka-wloska', name: 'szynka włoska', prices: by(8, 10.5, 20) },
    { id: 'potrawka-po-bolonsku', name: 'potrawka po bolońsku', prices: by(11, 17, 23) },
    { id: 'kurczak', name: 'kurczak', prices: by(7.5, 10, 17) },
    { id: 'owoce-morza', name: 'owoce morza', prices: by(10, 12.5, 22) },
    { id: 'pomidory-suszone', name: 'pomidory suszone', prices: by(7.5, 9.5, 15) },
  ] },
  sosy: { name: 'Dodatkowe sosy', min: 0, max: 3, options: [
    { id: 'sos-pomidorowy', name: 'pomidorowy', price: 300 },
    { id: 'sos-czosnkowy', name: 'czosnkowy', price: 300 },
    { id: 'sos-pikantny', name: 'pikantny pomidorowo-cebulowy', price: 300 },
  ] },
  mieso: { name: 'Mięso', min: 1, max: 1, options: [{ id: 'mieso-drobiowe', name: 'drobiowe', price: 0 }, { id: 'mieso-wieprzowe', name: 'wieprzowe', price: 0 }] },
  dodatek: { name: 'Dodatek', min: 1, max: 1, options: [{ id: 'frytki', name: 'frytki', price: 0 }, { id: 'ryz', name: 'ryż', price: 0 }] },
  tagliatelle: { name: 'Do wyboru', min: 1, max: 1, options: [{ id: 'losos', name: 'łosoś wędzony', price: 0 }, { id: 'szynka-parmenska', name: 'szynka parmeńska', price: 0 }] },
};

const menu = { version: '2026-12-31', categories, groups };
writeFileSync(new URL('../js/menu.json', import.meta.url), `${JSON.stringify(menu, null, 1)}\n`);
console.log(categories.map((c) => `${c.name}: ${c.items.length}`).join('\n'));
