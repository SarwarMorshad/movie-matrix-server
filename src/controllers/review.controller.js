const { collections } = require("../config/db");
const { handle, toObjectId } = require("../utils/http");
const { averageRating, refreshMovieRating } = require("../utils/ratings");
const { isOwnerOrAdmin } = require("../middleware/auth");
const { TmdbError } = require("../services/tmdb");
const { positiveInt } = require("../utils/tmdbShape");
const { fetchFilmCard } = require("./film.controller");
const { fetchSeriesCard } = require("./tv.controller");

const { reviews, movies } = collections;

// Reviews, one per account and title:
//   member's movie: { movieId, ...review }                                 (movieId = our MongoDB id)
//   film / series:  { mediaType: "film" | "series", tmdbId, title, posterUrl, ...review }   (TMDB ids)
// review = { rating, comment, userEmail, userName, userPhoto, createdAt, updatedAt?, moderated }

const FETCH_CARD = { film: fetchFilmCard, series: fetchSeriesCard };
const MAX_COMMENT = 2000; // same limit as the form

// { value } or { error } for what the form sends
const cleanRating = (input) => {
  const value = Number(input);
  return input !== "" && value >= 1 && value <= 10 ? { value } : { error: "Rating must be between 1 and 10" };
};
const cleanComment = (input) => {
  if (input == null) return { value: "" };
  if (typeof input !== "string") return { error: "The comment must be text" };
  if (input.length > MAX_COMMENT) return { error: `Keep your review under ${MAX_COMMENT} characters` };
  return { value: input.trim() };
};

// Approved reviews for a member's movie
const getMovieReviews = handle("Error fetching reviews", async (req, res) => {
  res.send(await reviews.find({ movieId: req.params.movieId, moderated: true }).sort({ createdAt: -1 }).toArray());
});

// GET /reviews/:type/:id  (type: film | series, TMDB id)
// -> { reviews: [{ _id, rating, comment, userName, userPhoto, createdAt, updatedAt, mine, hidden }], communityRating }
// Public, so it leaves out reviewers' email addresses; `mine` marks the logged-in user's own.
// A review an admin has hidden is sent to its author only (`hidden: true`) and doesn't count.
const getTitleReviews = handle("Error fetching reviews", async (req, res) => {
  const { type } = req.params;
  const tmdbId = positiveInt(req.params.id);
  if (!Object.hasOwn(FETCH_CARD, type) || !tmdbId) return res.status(400).send({ message: "Use /reviews/film/:id or /reviews/series/:id" });

  const isMine = (r) => Boolean(req.user?.email) && r.userEmail === req.user.email;
  const all = await reviews.find({ mediaType: type, tmdbId }).sort({ createdAt: -1 }).toArray();
  const isHidden = (r) => r.moderated !== true;
  res.set("Cache-Control", "no-cache"); // `mine` depends on who asks
  res.send({
    reviews: all.filter((r) => !isHidden(r) || isMine(r)).map((r) => ({
      _id: r._id,
      rating: r.rating,
      comment: r.comment,
      userName: r.userName,
      userPhoto: r.userPhoto,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt || null,
      mine: isMine(r),
      hidden: isHidden(r),
    })),
    communityRating: averageRating(all.filter((r) => !isHidden(r))),
  });
});

// What is being reviewed: { key } finds its reviews, { extra } is saved with a new one.
// The title and poster come from TMDB here, so the client can't make them up. null = no such title.
async function findTarget({ movieId, type, tmdbId }) {
  if (movieId) {
    const _id = toObjectId(movieId);
    const exists = _id && (await movies.countDocuments({ _id }, { limit: 1 }));
    return exists ? { key: { movieId: String(movieId) }, extra: {} } : null;
  }
  const id = positiveInt(tmdbId);
  if (!Object.hasOwn(FETCH_CARD, type) || !id) return null;
  const { title, posterUrl } = await FETCH_CARD[type](id);
  return { key: { mediaType: type, tmdbId: id }, extra: { title, posterUrl } };
}

// The logged-in user's reviews
const getMyReviews = handle("Error fetching user reviews", async (req, res) => {
  res.send(await reviews.find({ userEmail: req.user.email }).sort({ createdAt: -1 }).toArray());
});

// Add a review as the logged-in user
// POST /reviews { movieId, rating, comment? } or { type: "film" | "series", tmdbId, rating, comment? }
const createReview = handle("Error adding review", async (req, res) => {
  const body = req.body || {};
  const rating = cleanRating(body.rating);
  if (rating.error) return res.status(400).send({ message: rating.error });
  const comment = cleanComment(body.comment);
  if (comment.error) return res.status(400).send({ message: comment.error });

  let target;
  try {
    target = await findTarget(body);
  } catch (error) {
    if (error instanceof TmdbError) return res.status(error.status).send({ message: error.message });
    throw error;
  }
  if (!target) return res.status(404).send({ message: "Title not found" });

  const userEmail = req.user.email;
  if (await reviews.findOne({ ...target.key, userEmail })) {
    return res.status(409).send({ message: "You have already reviewed this title" });
  }

  const review = {
    ...target.key,
    ...target.extra,
    rating: rating.value,
    comment: comment.value,
    userEmail,
    // From the account, not the request, so nobody can post under another name
    userName: req.user.name || "Anonymous",
    userPhoto: req.user.picture || null,
    createdAt: new Date(),
    moderated: true, // shown straight away; admins can hide it
  };
  const result = await reviews.insertOne(review);
  await refreshMovieRating(review.movieId);

  res.status(201).send({ message: "Review added successfully", review: { ...review, _id: result.insertedId } });
});

// Update a review (owner or admin)
const updateReview = handle("Error updating review", async (req, res) => {
  const _id = toObjectId(req.params.id);
  if (!_id) return res.status(400).send({ message: "Invalid review id" });

  const { rating, comment } = req.body || {};
  const review = await reviews.findOne({ _id });
  if (!review) return res.status(404).send({ message: "Review not found" });
  if (!isOwnerOrAdmin(req.user, review.userEmail)) {
    return res.status(403).send({ message: "You can only update your own reviews" });
  }
  const newRating = rating === undefined ? { value: review.rating } : cleanRating(rating);
  const newComment = comment === undefined ? { value: review.comment } : cleanComment(comment);
  const error = newRating.error || newComment.error;
  if (error) return res.status(400).send({ message: error });

  const result = await reviews.updateOne(
    { _id },
    {
      $set: {
        rating: newRating.value,
        comment: newComment.value,
        updatedAt: new Date(),
      },
    }
  );
  await refreshMovieRating(review.movieId);

  res.send({ message: "Review updated successfully", result });
});

// Delete a review (owner or admin)
const deleteReview = handle("Error deleting review", async (req, res) => {
  const _id = toObjectId(req.params.id);
  if (!_id) return res.status(400).send({ message: "Invalid review id" });

  const review = await reviews.findOne({ _id });
  if (!review) return res.status(404).send({ message: "Review not found" });
  if (!isOwnerOrAdmin(req.user, review.userEmail)) {
    return res.status(403).send({ message: "You can only delete your own reviews" });
  }

  const result = await reviews.deleteOne({ _id });
  await refreshMovieRating(review.movieId);

  res.send({ message: "Review deleted successfully", result });
});

module.exports = { getMovieReviews, getTitleReviews, getMyReviews, createReview, updateReview, deleteReview };
