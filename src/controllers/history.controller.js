const { collections } = require("../config/db");
const { handle, toObjectId } = require("../utils/http");
const { TmdbError } = require("../services/tmdb");
const { fetchFilmCard } = require("./film.controller");
const { fetchSeriesCard } = require("./tv.controller");

const { history, movies } = collections;

// Viewing history ("Continue watching"), one per viewer profile:
//   { uid, profileId, type: "film" | "series" | "movie", titleId, card, viewedAt }
// A title appears once; viewing it again moves it to the front. Routes run after withProfile.

const KEEP = 40; // titles kept per profile
const MEMBER_FIELDS = { title: 1, posterUrl: 1, releaseYear: 1, rating: 1, genre: 1, language: 1, duration: 1 };

// The card to show for a title, looked up on the server so the client can't save made-up ones
async function cardFor(type, id) {
  if (type === "film" || type === "series") {
    const tmdbId = Number(id);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) return null;
    return { titleId: tmdbId, card: await (type === "film" ? fetchFilmCard : fetchSeriesCard)(tmdbId) };
  }
  if (type === "movie") {
    const _id = toObjectId(id);
    const movie = _id && (await movies.findOne({ _id }, { projection: MEMBER_FIELDS }));
    return movie ? { titleId: String(movie._id), card: { ...movie, _id: String(movie._id) } } : null;
  }
  return null;
}

// GET /history/me?limit=  -> { items: [{ type, viewedAt, ...card }] }, newest first
const getHistory = handle("Error fetching history", async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), KEEP);
  const rows = await history
    .find({ uid: req.user.uid, profileId: req.profile.id })
    .sort({ viewedAt: -1 })
    .limit(limit)
    .toArray();
  res.send({ items: rows.map((r) => ({ ...r.card, type: r.type, viewedAt: r.viewedAt })) });
});

// POST /history { type: "film" | "series" | "movie", id }
const recordView = handle("Error saving history", async (req, res) => {
  const { type, id } = req.body || {};
  let found;
  try {
    found = await cardFor(type, id);
  } catch (error) {
    if (error instanceof TmdbError) return res.status(error.status).send({ message: error.message });
    throw error;
  }
  if (!found) return res.status(400).send({ message: "Unknown title" });

  const key = { uid: req.user.uid, profileId: req.profile.id, type, titleId: found.titleId };
  await history.updateOne(key, { $set: { card: found.card, viewedAt: new Date() } }, { upsert: true });

  // Keep only the newest KEEP titles for this profile
  const old = await history
    .find({ uid: req.user.uid, profileId: req.profile.id }, { projection: { _id: 1 } })
    .sort({ viewedAt: -1 })
    .skip(KEEP)
    .toArray();
  if (old.length) await history.deleteMany({ _id: { $in: old.map((o) => o._id) } });

  res.status(201).send({ saved: true });
});

// DELETE /history/me/:type/:id  — take one title out of the row
const removeView = handle("Error removing from history", async (req, res) => {
  const { type, id } = req.params;
  const titleId = type === "movie" ? String(id) : Number(id);
  await history.deleteOne({ uid: req.user.uid, profileId: req.profile.id, type, titleId });
  res.send({ removed: true });
});

// DELETE /history/me  — clear this profile's history
const clearHistory = handle("Error clearing history", async (req, res) => {
  const { deletedCount } = await history.deleteMany({ uid: req.user.uid, profileId: req.profile.id });
  res.send({ cleared: deletedCount });
});

module.exports = { cardFor, getHistory, recordView, removeView, clearHistory };
