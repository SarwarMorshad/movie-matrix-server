const { collections } = require("../config/db");
const { handle, toObjectId } = require("../utils/http");
const { refreshMovieRating } = require("../utils/ratings");
const { isConfigured } = require("../services/tmdb");
const { isKidsRequest } = require("../config/kids");
const { fetchFilmCard } = require("./film.controller");
const { fetchSeriesCard } = require("./tv.controller");

const { reviews, movies, settings } = collections;

// Admin: members' movies, review moderation and the home page hero picks.
// Admin routes run after verifyToken + requireAdmin; GET /hero is public.

const PAGE_SIZE = 20;
const HERO_MAX = 6;
const HERO_KEY = "heroPicks";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const searchOf = (req) => String(req.query.search || "").trim().slice(0, 100);
const pageOf = (req) => Math.max(parseInt(req.query.page, 10) || 1, 1);

// { items, total, page, totalPages } for a find() with a 20-per-page window
async function paged(collection, filter, sort, req) {
  const total = await collection.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pageOf(req), totalPages);
  const items = await collection
    .find(filter)
    .sort(sort)
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE)
    .toArray();
  return { items, total, page, totalPages };
}

// ---------- Reviews ----------
// Reviews show straight away; an admin can hide one (kept, but off the site and
// out of the movie's community rating) or delete it with DELETE /reviews/:id.
// A review is visible when `moderated` is true.

// GET /admin/reviews?search=&status=visible|hidden&page=
// -> { reviews: [row], total, page, totalPages, summary: { total, hidden } }
const listReviews = handle("Error listing reviews", async (req, res) => {
  const filter = {};
  if (req.query.status === "hidden") filter.moderated = { $ne: true };
  if (req.query.status === "visible") filter.moderated = true;

  const search = searchOf(req);
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    const movieIds = (await movies.find({ title: rx }, { projection: { _id: 1 } }).toArray()).map((m) => String(m._id));
    filter.$or = [{ comment: rx }, { userName: rx }, { userEmail: rx }, { title: rx }, { movieId: { $in: movieIds } }];
  }

  const [{ items, total, page, totalPages }, all, hidden] = await Promise.all([
    paged(reviews, filter, { createdAt: -1 }, req),
    reviews.countDocuments(),
    reviews.countDocuments({ moderated: { $ne: true } }),
  ]);

  const ids = [...new Set(items.map((r) => r.movieId))].map(toObjectId).filter(Boolean);
  const byId = Object.fromEntries(
    (await movies.find({ _id: { $in: ids } }, { projection: { title: 1, posterUrl: 1 } }).toArray()).map((m) => [String(m._id), m])
  );

  res.send({
    reviews: items.map((r) => ({
      _id: r._id,
      type: r.mediaType || "movie", // film | series (TMDB) | movie (a member's)
      titleId: r.tmdbId ?? r.movieId,
      title: r.title || byId[r.movieId]?.title || null, // null: the member's movie was deleted
      posterUrl: r.posterUrl || byId[r.movieId]?.posterUrl || null,
      rating: r.rating,
      comment: r.comment || "",
      userName: r.userName || null,
      userEmail: r.userEmail,
      userPhoto: r.userPhoto || null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt || null,
      hidden: r.moderated !== true,
      hiddenAt: r.hidden?.at || null,
      hiddenBy: r.hidden?.by || null,
    })),
    total,
    page,
    totalPages,
    summary: { total: all, hidden },
  });
});

// PATCH /admin/reviews/:id { hidden: true | false }
const setReviewHidden = handle("Error updating review", async (req, res) => {
  const _id = toObjectId(req.params.id);
  if (!_id) return res.status(400).send({ message: "Invalid review id" });
  const { hidden } = req.body || {};
  if (typeof hidden !== "boolean") return res.status(400).send({ message: "hidden must be true or false" });

  const review = await reviews.findOne({ _id });
  if (!review) return res.status(404).send({ message: "Review not found" });

  await reviews.updateOne(
    { _id },
    hidden
      ? { $set: { moderated: false, hidden: { at: new Date(), by: req.user.email } } }
      : { $set: { moderated: true }, $unset: { hidden: "" } }
  );
  await refreshMovieRating(review.movieId); // hidden reviews don't count toward the rating

  res.send({ _id, hidden });
});

// ---------- Movies (the members' catalogue) ----------
// Editing and deleting use the existing PUT / DELETE /movies/:id, which allow admins.

const MOVIE_SORTS = {
  newest: { _id: -1 },
  oldest: { _id: 1 },
  title: { title: 1 },
  rating: { rating: -1 },
  reviews: { reviewCount: -1, _id: -1 },
};

// GET /admin/movies?search=&sort=newest|oldest|title|rating|reviews&page=
// -> { movies: [row], total, page, totalPages, summary: { total, contributors } }
const listMovies = handle("Error listing movies", async (req, res) => {
  const filter = {};
  const search = searchOf(req);
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ title: rx }, { director: rx }, { addedBy: rx }];
  }
  const sort = MOVIE_SORTS[req.query.sort] || MOVIE_SORTS.newest;

  const [{ items, total, page, totalPages }, all, contributors] = await Promise.all([
    paged(movies, filter, sort, req),
    movies.countDocuments(),
    movies.aggregate([{ $match: { addedBy: { $nin: [null, ""] } } }, { $group: { _id: "$addedBy" } }, { $count: "n" }]).toArray(),
  ]);

  res.send({
    movies: items.map((m) => ({
      _id: m._id,
      title: m.title,
      posterUrl: m.posterUrl || null,
      releaseYear: m.releaseYear || null,
      genre: Array.isArray(m.genre) ? m.genre : m.genre ? String(m.genre).split(/\s*,\s*/) : [], // older movies store text
      director: m.director || null,
      rating: m.rating ?? null,
      communityRating: m.communityRating ?? null,
      reviewCount: m.reviewCount || 0,
      addedBy: m.addedBy || null,
      createdAt: m._id.getTimestamp(),
    })),
    total,
    page,
    totalPages,
    summary: { total: all, contributors: contributors[0]?.n || 0 },
  });
});

// ---------- Hero picks ----------
// Admins choose up to 6 TMDB films / series for the home page hero, in order.
// With no picks the hero stays automatic (this week's trending titles).

const cardOf = async ({ type, id }) => {
  try {
    const card = await (type === "series" ? fetchSeriesCard : fetchFilmCard)(id);
    return { ...card, featured: true };
  } catch {
    return null; // the title is gone from TMDB, or TMDB is down
  }
};

const heroCards = async () => {
  const saved = await settings.findOne({ _id: HERO_KEY });
  const picks = saved?.items || [];
  if (!picks.length || !isConfigured()) return { items: [], updatedAt: saved?.updatedAt || null, updatedBy: saved?.updatedBy || null };
  const cards = await Promise.all(picks.map(cardOf));
  return { items: cards.filter(Boolean), updatedAt: saved.updatedAt, updatedBy: saved.updatedBy };
};

// GET /hero -> { items: [card] } (public; empty means "use trending")
// Kids profiles always get the automatic, kid-safe hero.
const getHero = handle("Error fetching hero", async (req, res) => {
  res.set("Cache-Control", "no-cache"); // changes the moment an admin saves
  if (isKidsRequest(req)) return res.send({ items: [] });
  res.send({ items: (await heroCards()).items });
});

// GET /admin/hero -> { items: [card], updatedAt, updatedBy }
const getHeroPicks = handle("Error fetching hero picks", async (req, res) => {
  res.send(await heroCards());
});

// PUT /admin/hero { items: [{ type: "film" | "series", id }] } (up to 6, in order; [] = automatic)
const saveHeroPicks = handle("Error saving hero picks", async (req, res) => {
  const input = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!input) return res.status(400).send({ message: "items must be a list" });

  const seen = new Set();
  const items = [];
  for (const raw of input) {
    const type = raw?.type === "series" ? "series" : raw?.type === "film" ? "film" : null;
    const id = parseInt(raw?.id, 10);
    if (!type || !(id > 0)) return res.status(400).send({ message: "Each pick needs a type (film or series) and an id" });
    if (seen.has(`${type}-${id}`)) continue;
    seen.add(`${type}-${id}`);
    items.push({ type, id });
  }
  if (items.length > HERO_MAX) return res.status(400).send({ message: `Pick up to ${HERO_MAX} titles` });

  const cards = await Promise.all(items.map(cardOf));
  const missing = items.filter((_, i) => !cards[i]);
  if (missing.length) return res.status(400).send({ message: "Some titles couldn't be found on TMDB" });
  const noBackdrop = cards.filter((c) => !c.backdropUrl).map((c) => c.title);
  if (noBackdrop.length) return res.status(400).send({ message: `No wide picture for: ${noBackdrop.join(", ")}` });

  await settings.updateOne(
    { _id: HERO_KEY },
    { $set: { items, updatedAt: new Date(), updatedBy: req.user.email } },
    { upsert: true }
  );
  res.send(await heroCards());
});

module.exports = { listReviews, setReviewHidden, listMovies, getHero, getHeroPicks, saveHeroPicks };
