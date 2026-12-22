// npm test - schematy rozmow: Pan czy Pani, odmiana miasta, wybor profilu i edycja wstawek
process.env.DB_FILE = ":memory:";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { detectGender, personOf } = require("./gender");
const { cityForms } = require("./cityForms");
const { listBlocks, saveBlock, tokenValues } = require("./scriptSource");
const { mapRowsToLeads } = require("./csvImport");

const build = (file, lead) => JSON.stringify(require(`./scriptsData/${file}`).buildScript(lead, { name: "Test" }));
const FILES = ["default", "fotografowie", "kosmetyczki", "restauracje"];

test("plec jest pewna tylko przy imieniu z nazwiskiem, inaczej zostaje Pan/Pani", () => {
  for (const [text, gender, sure] of [
    ["Salon Fryzjerski Anna Zmyślona", "k", true], ["ZMYŚLONY TOMASZ fryzjer", "m", true], ["Gabinet Moniki Zmyślonej", "k", true], ["Kuba Zmyślony Barber", "m", true],
    ["Salon Beata", "k", false], ["Magda Hair Studio", "k", false], ["Visage", "", false], ["Anna i Piotr Zmyśleni", "", false], ["Jan Kowalska", "m", false],
  ]) {
    const r = detectGender(text);
    assert.deepEqual([r.gender, r.sure], [gender, sure], text);
  }
  assert.equal(detectGender("Fryzjer Anna Rozprza", "Rozprza").sure, false); // miasto to nie nazwisko
});

test("reczny wybor wygrywa z wlascicielem ze scrapera, a wlasciciel z nazwa", () => {
  const lead = { company_name: "Studio Jan Zmyślony", research_notes: "15 opinii | Właściciel: Kasia" };
  assert.equal(personOf(lead).gender, "k");
  assert.equal(personOf({ ...lead, gender: "m" }).gender, "m");
  assert.equal(personOf({ ...lead, gender: "?" }).gender, "");
  assert.equal(personOf({ company_name: "Salon Beata" }).gender, "");
});

test("miasto odmienia sie, a nieznane dostaje forme, ktora zawsze pasuje", () => {
  assert.deepEqual(cityForms("Zgierz"), { name: "Zgierz", near: "z okolic Zgierza", from: "ze Zgierza", in: "w Zgierzu" });
  assert.equal(cityForms("Włodzimierzów").in, "we Włodzimierzowie");
  assert.equal(cityForms("Radomsko (okolice)").in, "w Radomsku");
  assert.equal(cityForms("Nibylandia").from, "z miejscowości Nibylandia");
});

test("schemat mowi o profilu, ktory firma ma, i we wlasciwej formie", () => {
  const lead = { company_name: "Studio Anna Zmyślona", city: "Rozprza", tag_instagram: 1, tag_facebook: 1 };
  for (const f of ["default", "fotografowie", "kosmetyczki"]) {
    assert.match(build(f, lead), /na Instagramie/, f);
    assert.match(build(f, { ...lead, hook: "facebook" }), /profil<\/em> <em data-t=\\"platform\\">na Facebooku/, f);
    assert.match(build(f, { ...lead, hook: "booksy" }), /na Instagramie/, f); // nie ma Booksy, wiec nie mowimy o Booksy
    assert.doesNotMatch(build(f, { ...lead, tag_instagram: 0, tag_facebook: 0 }), /na Instagramie|na Facebooku/, f);
  }
  for (const f of FILES) {
    assert.doesNotMatch(build(f, lead), /Panu?\/Pani|>Pan</, f);
    assert.match(build(f, { ...lead, company_name: "Visage" }), /Pan\/Pani|Pana\/Pani|Panu\/Pani/, f);
    assert.doesNotMatch(build(f, { ...lead, company_name: "<b>x</b>" }), /<b>x/, f);
  }
});

test("kazdy fragment da sie edytowac, a wstawki przezywaja zapis", () => {
  for (const f of FILES) assert.ok(listBlocks(f).every((b) => b.raw !== null && !b.raw.includes("{js:")), f);
  const file = path.join(__dirname, "scriptsData", "zz-test.js");
  const edited = path.join(__dirname, "..", "data", "scripts", "zz-test.js");
  fs.copyFileSync(path.join(__dirname, "scriptsData", "restauracje.js"), file);
  try {
    const raw = `Widziałem {Pana|Pani} {profil} {na platformie}, jestem {z miasta} i {z okolic miasta}, {w mieście}: {firma} {miasto} {platforma} {platformy}{inne platformy} "cudzysłów" <em>[data]</em>`;
    saveBlock("zz-test", 0, raw);
    assert.equal(listBlocks("zz-test")[0].raw, raw);
    delete require.cache[require.resolve(file)];
    assert.match(build("zz-test", { company_name: "X", city: "Sulejów", tag_facebook: 1, gender: "m" }), /Pana<\/em> .*na Facebooku.*z Sulejowa.*w Sulejowie/);
  } finally {
    for (const f of [file, `${file}.bak`, edited]) fs.rmSync(f, { force: true });
  }
  assert.ok(Object.values(tokenValues({ company_name: "X", city: "" })).every((v) => typeof v === "string"));
});

test("plec z pliku od scrapera: tylko k albo m", () => {
  const g = (v) => mapRowsToLeads([{ Firma: "A", "Płeć": v }], [])[0].gender;
  assert.deepEqual(["k", "M", "kobieta?", ""].map(g), ["k", "m", "", ""]);
});
