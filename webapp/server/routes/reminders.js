const express = require("express");
const reminders = require("../reminders");
const calendarSync = require("../calendarSync");

const router = express.Router();

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (!err.status) console.error("[przypomnienia]", err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Błąd serwera" });
  }
};
// iCloud od razu, zeby front mogl powiedziec, czy wpis juz tam jest
const saved = async (r) => ({ ...r, icloud: (await calendarSync.flushForReminder(r.id)).inCalendars.map((x) => x.name) });

// POST /api/reminders { title, when_at, note?, who? ("" = dla obu), duration_min?, lead_id? }
router.post("/", handle(async (req) => saved(reminders.add(req.body || {}, req.user))));
router.patch("/:id(\\d+)", handle(async (req) => saved(reminders.update(Number(req.params.id), req.body || {}))));
router.delete("/:id(\\d+)", handle(async (req) => {
  const r = reminders.remove(Number(req.params.id));
  await calendarSync.flushForReminder(r.id);
  return { ok: true };
}));

module.exports = router;
