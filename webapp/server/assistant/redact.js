// Ostatnia siatka przed tym, co widzi Claude: nawet gdyby ktos wpisal PESEL, numer dowodu, konta
// albo adres domowy w notatke czy dokument, wycinamy je z wyniku. Narzedzia i tak nie czytaja tych kolumn.

const db = require("../db");

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function redact(text) {
  let out = String(text);
  const c = db.prepare("SELECT pesel, id_card, bank_account, address FROM contractor WHERE id = 1").get() || {};
  for (const value of [c.pesel, c.id_card, c.bank_account]) {
    const chars = String(value || "").replace(/[^0-9a-z]/gi, "");
    // ten sam numer zapisany ze spacjami albo myslnikami tez
    if (chars.length >= 6) out = out.replace(new RegExp(chars.split("").join("[ \\u00a0-]?"), "gi"), "[ukryte]");
  }
  const address = String(c.address || "").trim();
  if (address.length >= 6) out = out.replace(new RegExp(escapeRe(address), "gi"), "[ukryte]");
  return out
    .replace(/(?<!\d)(?:PL ?)?\d{2}(?: ?\d{4}){6}(?!\d)/g, "[ukryte]") // numer konta
    .replace(/sk-ant-[\w-]+/g, "[ukryte]");
}

module.exports = { redact };
