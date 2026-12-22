// npm test - import CSV: linki do social mediow i ocena Google ze scrapera
const test = require("node:test");
const assert = require("node:assert/strict");
const { mapRowsToLeads } = require("./csvImport");

const one = (row) => mapRowsToLeads([row], ["Nikodem", "Sylwester"])[0];

test("link w kolumnie instagram/facebook zaznacza tag i zostaje w notatkach", () => {
  const l = one({ nazwa: "Salon", instagram: "https://www.instagram.com/salon.test", facebook: "https://www.facebook.com/profile.php?id=100", tiktok: "" });
  assert.deepEqual([l.tag_instagram, l.tag_facebook, l.tag_tiktok], [1, 1, 0]);
  assert.match(l.research_notes, /IG: https:\/\/www\.instagram\.com\/salon\.test/);
  assert.match(l.research_notes, /FB: https:\/\/www\.facebook\.com\/profile\.php\?id=100/);
  assert.equal(l.website_url, ""); // profil to nie strona www
});

test("przeczenie w notatkach nie zaznacza tagu, a link do profilu zaznacza", () => {
  assert.equal(one({ nazwa: "A", notatki: "brak FB, jest IG" }).tag_facebook, 0);
  assert.equal(one({ nazwa: "A", notatki: "brak FB, jest IG" }).tag_instagram, 1);
  assert.equal(one({ nazwa: "A", notatki: "brak strony www FB: https://facebook.com/salon" }).tag_facebook, 1);
});

test("ocena z Google nie udaje naszej jakosci leada", () => {
  const l = one({ nazwa: "A", jakosc: "4", ocena: "5" });
  assert.equal(l.quality, "4");
  assert.match(l.research_notes, /Ocena Google: 5/);
});
