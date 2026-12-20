const { collections } = require("../config/db");
const { toObjectId } = require("./http");

// Average score of some reviews to one decimal, or null when there are none
const averageRating = (reviews) =>
  reviews.length ? parseFloat((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)) : null;

// Recalculates a movie's community rating (average of approved member reviews)
// and review count. The movie's own `rating` is never touched: before, reviews
// overwrote it, and deleting the last review reset it to 0.
// Does nothing for films and series (no movieId): theirs is worked out when read.
async function refreshMovieRating(movieId) {
  const _id = toObjectId(movieId);
  if (!_id) return;

  const reviews = await collections.reviews.find({ movieId, moderated: true }).toArray();
  await collections.movies.updateOne({ _id }, { $set: { communityRating: averageRating(reviews), reviewCount: reviews.length } });
}

module.exports = { averageRating, refreshMovieRating };
