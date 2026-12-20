const { collections } = require("../config/db");
const { tmdbGet, TmdbError } = require("../services/tmdb");
const { handle } = require("../utils/http");
const { HOUR, handleTmdb, positiveInt } = require("../utils/tmdbShape");
const film = require("./film.controller");
const tv = require("./tv.controller");
const { isKidsRequest } = require("../config/kids");

const { reminders } = collections;

// "New & upcoming": films and series by release date, and the "Remind me" list of each
// viewer profile:
//   { uid, profileId, type: "film" | "series", titleId, releaseDate: "2027-01-14" | null, card, createdAt }
// A film's date is its first release anywhere; a series' date is its first episode.

const UPCOMING_DAYS = 180;
const NEW_DAYS = 30;
const PAGES = 2; // of 20 titles, per kind
const MAX_REMINDERS = 100; // waiting for release, per profile
const KEEP_DAYS = 30; // a released title stays on the reminder list this long

const dateIn = (days) => new Date(Date.now() + days * 24 * HOUR * 1000).toISOString().slice(0, 10);

const KINDS = {
  film: { path: "/movie", discover: "/discover/movie", date: "primary_release_date", dateOf: (m) => m.release_date || null, toCard: film.toCard, kids: film.kidsQuery },
  series: { path: "/tv", discover: "/discover/tv", date: "first_air_date", dateOf: (t) => t.first_air_date || null, toCard: tv.toCard, kids: tv.kidsQuery },
};

const toDatedCard = (type, raw) => ({ ...KINDS[type].toCard(raw), releaseDate: KINDS[type].dateOf(raw) });

const WINDOWS = {
  upcoming: { from: 1, to: UPCOMING_DAYS },
  new: { from: -NEW_DAYS, to: 0 },
};

// The most popular titles of one kind released between two days
async function released(type, when, kids) {
  const { discover, date, kids: kidsQuery } = KINDS[type];
  const { from, to } = WINDOWS[when];
  const params = {
    sort_by: "popularity.desc",
    ...(kids ? kidsQuery(when) : {}),
    include_adult: false,
    [`${date}.gte`]: dateIn(from),
    [`${date}.lte`]: dateIn(to),
  };
  const pages = await Promise.all(Array.from({ length: PAGES }, (_, i) => tmdbGet(discover, { ...params, page: i + 1 }, 6 * HOUR)));
  // A title can move from one page to the next between two requests
  const byId = new Map(pages.flatMap((p) => p.results || []).map((t) => [t.id, t]));
  return [...byId.values()].filter((t) => t.poster_path && KINDS[type].dateOf(t)).map((t) => toDatedCard(type, t));
}

// GET /releases/:when  (upcoming: the next 180 days, soonest first | new: the last 30 days, newest first)
// -> { results: [{ ...card, type, releaseDate }] }, up to 40 films and 40 series
const getReleases = handleTmdb("Error fetching releases", async (req, res) => {
  const { when } = req.params;
  if (!Object.hasOwn(WINDOWS, when)) return res.status(400).send({ message: "Use /releases/upcoming or /releases/new" });
  const kids = isKidsRequest(req);
  const results = (await Promise.all(Object.keys(KINDS).map((type) => released(type, when, kids)))).flat();
  results.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
  if (when === "new") results.reverse();
  res.send({ results });
});

// ---------- Reminders ----------

const ownerOf = (req) => ({ uid: req.user.uid, profileId: req.profile.id });

// The profile's reminders, soonest first, undated last: [{ ...card, type, releaseDate }].
// Release dates move, so the ones still waiting are looked up again (cached for a day).
async function currentReminders(req) {
  const today = dateIn(0);
  const rows = await reminders
    .find({ ...ownerOf(req), $or: [{ releaseDate: null }, { releaseDate: { $gte: dateIn(-KEEP_DAYS) } }] })
    .toArray();

  const items = await Promise.all(
    rows.map(async (row) => {
      const saved = { ...row.card, type: row.type, releaseDate: row.releaseDate };
      if (row.releaseDate && row.releaseDate <= today) return saved;
      try {
        const now = toDatedCard(row.type, await tmdbGet(`${KINDS[row.type].path}/${row.titleId}`, {}, 24 * HOUR));
        const { releaseDate, ...card } = now;
        if (releaseDate !== row.releaseDate) await reminders.updateOne({ _id: row._id }, { $set: { releaseDate, card } });
        return now;
      } catch {
        return saved; // TMDB is down or dropped the title: show what was saved
      }
    })
  );
  items.sort((a, b) => (a.releaseDate || "9999").localeCompare(b.releaseDate || "9999"));
  return items;
}

// GET /reminders/me -> { items }
const getReminders = handle("Error fetching reminders", async (req, res) => {
  res.send({ items: await currentReminders(req) });
});

// POST /reminders { type: "film" | "series", id } -> 201 { ...card, type, releaseDate }
const addReminder = handle("Error saving the reminder", async (req, res) => {
  const { type } = req.body || {};
  const titleId = positiveInt(req.body?.id);
  if (!["film", "series"].includes(type) || !titleId) return res.status(400).send({ message: "Unknown title" });

  let item;
  try {
    item = toDatedCard(type, await tmdbGet(`${KINDS[type].path}/${titleId}`, {}, 24 * HOUR));
  } catch (error) {
    if (error instanceof TmdbError) return res.status(error.status).send({ message: error.message });
    throw error;
  }
  const today = dateIn(0);
  const { releaseDate, ...card } = item;
  if (releaseDate && releaseDate <= today) return res.status(400).send({ code: "ALREADY_RELEASED", message: "This one is already out" });

  const key = { ...ownerOf(req), type, titleId };
  const waiting = await reminders.countDocuments({ ...ownerOf(req), $or: [{ releaseDate: null }, { releaseDate: { $gt: today } }] });
  if (waiting >= MAX_REMINDERS && !(await reminders.findOne(key))) {
    return res.status(409).send({ code: "REMINDER_LIMIT", message: `You can have up to ${MAX_REMINDERS} reminders` });
  }
  await reminders.updateOne(key, { $set: { releaseDate, card }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
  res.status(201).send(item);
});

// DELETE /reminders/me/:type/:id
const removeReminder = handle("Error removing the reminder", async (req, res) => {
  await reminders.deleteOne({ ...ownerOf(req), type: req.params.type, titleId: Number(req.params.id) });
  res.send({ removed: true });
});

module.exports = { getReleases, currentReminders, getReminders, addReminder, removeReminder };
