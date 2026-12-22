// "z Rozprzy", "w Rozprzy": odmiana miejscowosci do schematow rozmow. Nieznane miasto dostaje forme
// "miejscowości X", ktora zawsze jest poprawna. Nowe miasto = jedna linijka: mianownik: [z kogo, w kim].
const FORMS = {
  "Aleksandrów Łódzki": ["Aleksandrowa Łódzkiego", "Aleksandrowie Łódzkim"], "Bełchatów": ["Bełchatowa", "Bełchatowie"], "Będków": ["Będkowa", "Będkowie"],
  "Bochnia": ["Bochni", "Bochni"], "Brzeziny": ["Brzezin", "Brzezinach"], "Bydgoszcz": ["Bydgoszczy", "Bydgoszczy"], "Czerniewice": ["Czerniewic", "Czerniewicach"],
  "Częstochowa": ["Częstochowy", "Częstochowie"], "Drużbice": ["Drużbic", "Drużbicach"], "Garwolin": ["Garwolina", "Garwolinie"], "Gdańsk": ["Gdańska", "Gdańsku"],
  "Gdynia": ["Gdyni", "Gdyni"], "Gidle": ["Gidli", "Gidlach"], "Głowno": ["Głowna", "Głownie"], "Gorzędów": ["Gorzędowa", "Gorzędowie"], "Inowłódz": ["Inowłodza", "Inowłodzu"],
  "Kamieńsk": ["Kamieńska", "Kamieńsku"], "Katowice": ["Katowic", "Katowicach"], "Kiełczygłów": ["Kiełczygłowa", "Kiełczygłowie"], "Kleszczów": ["Kleszczowa", "Kleszczowie"],
  "Koluszki": ["Koluszek", "Koluszkach"], "Kościan": ["Kościana", "Kościanie"], "Kraków": ["Krakowa", "Krakowie"], "Kutno": ["Kutna", "Kutnie"],
  "Leszno": ["Leszna", "Lesznie"], "Lgota Wielka": ["Lgoty Wielkiej", "Lgocie Wielkiej"], "Lublin": ["Lublina", "Lublinie"], "Łask": ["Łasku", "Łasku"], "Łeba": ["Łeby", "Łebie"],
  "Łęczyca": ["Łęczycy", "Łęczycy"], "Łowicz": ["Łowicza", "Łowiczu"], "Łódź": ["Łodzi", "Łodzi"], "Moszczenica": ["Moszczenicy", "Moszczenicy"], "Olsztyn": ["Olsztyna", "Olsztynie"],
  "Opoczno": ["Opoczna", "Opocznie"], "Ozorków": ["Ozorkowa", "Ozorkowie"], "Pabianice": ["Pabianic", "Pabianicach"], "Pajęczno": ["Pajęczna", "Pajęcznie"],
  "Piotrków Trybunalski": ["Piotrkowa Trybunalskiego", "Piotrkowie Trybunalskim"], "Poddębice": ["Poddębic", "Poddębicach"], "Poznań": ["Poznania", "Poznaniu"],
  "Przedbórz": ["Przedborza", "Przedborzu"], "Radom": ["Radomia", "Radomiu"], "Radomsko": ["Radomska", "Radomsku"], "Rawa Mazowiecka": ["Rawy Mazowieckiej", "Rawie Mazowieckiej"],
  "Rozprza": ["Rozprzy", "Rozprzy"], "Sieradz": ["Sieradza", "Sieradzu"], "Skierniewice": ["Skierniewic", "Skierniewicach"], "Spała": ["Spały", "Spale"], "Stryków": ["Strykowa", "Strykowie"],
  "Sulejów": ["Sulejowa", "Sulejowie"], "Sulmierzyce": ["Sulmierzyc", "Sulmierzycach"], "Szczecin": ["Szczecina", "Szczecinie"], "Szczerców": ["Szczercowa", "Szczercowie"],
  "Tomaszów Mazowiecki": ["Tomaszowa Mazowieckiego", "Tomaszowie Mazowieckim"], "Toruń": ["Torunia", "Toruniu"], "Tuszyn": ["Tuszyna", "Tuszynie"], "Ujazd": ["Ujazdu", "Ujeździe"],
  "Warszawa": ["Warszawy", "Warszawie"], "Wieluń": ["Wielunia", "Wieluniu"], "Wieruszów": ["Wieruszowa", "Wieruszowie"], "Włodzimierzów": ["Włodzimierzowa", "Włodzimierzowie"],
  "Wola Krzysztoporska": ["Woli Krzysztoporskiej", "Woli Krzysztoporskiej"], "Wolbórz": ["Wolborza", "Wolborzu"], "Wrocław": ["Wrocławia", "Wrocławiu"], "Zduńska Wola": ["Zduńskiej Woli", "Zduńskiej Woli"],
  "Zelów": ["Zelowa", "Zelowie"], "Zgierz": ["Zgierza", "Zgierzu"], "Żytno": ["Żytna", "Żytnie"],
};

// "Radomsko (okolice)", "Spała (gm. Inowłódz)" -> sama miejscowosc
const base = (city) => String(city || "").replace(/\s*\(.*$/, "").trim();

function cityForms(raw) {
  const city = base(raw);
  if (!city) return { name: "miejscowość", near: "z okolic miejscowości [miasto]", from: "z miejscowości [miasto]", in: "w miejscowości [miasto]" };
  const [gen, loc] = FORMS[city] || [`miejscowości ${city}`, `miejscowości ${city}`];
  const from = /^[zsśźż][bcćdfghjklłmnńprsśtwzźż]/iu.test(gen) ? "ze" : "z";
  return { name: city, near: `z okolic ${gen}`, from: `${from} ${gen}`, in: `${/^[wf][bcćdfghjklłmnńprsśtwzźż]/iu.test(loc) ? "we" : "w"} ${loc}` };
}

module.exports = { cityForms };
