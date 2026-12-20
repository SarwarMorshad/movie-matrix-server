const { collections } = require("../config/db");
const { handle } = require("../utils/http");
const { TmdbError } = require("../services/tmdb");
const { cardFor } = require("./history.controller");

const { likes } = collections;

// 👍 / 👎 on any title, one answer per viewer profile:
//   { uid, profileId, type: "film" | "series" | "movie", titleId, value: "like" | "dislike", card, updatedAt }
// They steer the profile's suggestions (recommendation.controller.js) and aren't shown
// to anyone else. Routes run after withProfile.

const TYPES = ["film", "series", "movie"];
const VALUES = ["like", "dislike"];

// Finds the profile's answer for a title, or null when the type or id can't be right
function keyOf(req, type, id) {
  if (!TYPES.includes(type)) return null;
  const titleId = type === "movie" ? String(id) : Number(id);
  if (type !== "movie" && !(Number.isInteger(titleId) && titleId > 0)) return null;
  return { uid: req.user.uid, profileId: req.profile.id, type, titleId };
}

// GET /likes/me/:type/:id -> { value: "like" | "dislike" | null }
const getLike = handle("Error fetching your rating", async (req, res) => {
  const key = keyOf(req, req.params.type, req.params.id);
  if (!key) return res.status(400).send({ message: "Unknown title" });
  const found = await likes.findOne(key, { projection: { value: 1 } });
  res.send({ value: found?.value || null });
});

// PUT /likes { type, id, value: "like" | "dislike" | null } (null takes the answer back) -> { value }
const setLike = handle("Error saving your rating", async (req, res) => {
  const { type, id, value } = req.body || {};
  const key = keyOf(req, type, id);
  if (!key) return res.status(400).send({ message: "Unknown title" });

  if (value === null) {
    await likes.deleteOne(key);
    return res.send({ value: null });
  }
  if (!VALUES.includes(value)) return res.status(400).send({ message: "value must be like, dislike or null" });

  let found;
  try {
    found = await cardFor(type, id);
  } catch (error) {
    if (error instanceof TmdbError) return res.status(error.status).send({ message: error.message });
    throw error;
  }
  if (!found) return res.status(404).send({ message: "Title not found" });

  await likes.updateOne(key, { $set: { value, card: found.card, updatedAt: new Date() } }, { upsert: true });
  res.send({ value });
});

module.exports = { getLike, setLike };
