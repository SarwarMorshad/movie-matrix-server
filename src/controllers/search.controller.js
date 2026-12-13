const { collections } = require("../config/db");
const { tmdbGet } = require("../services/tmdb");
const { HOUR, handleTmdb, pageOf } = require("../utils/tmdbShape");
const { escapeRegex } = require("../utils/http");
const { toCard: filmCard, isKidsFilm } = require("./film.controller");
const { toCard: seriesCard, isKidsSeries } = require("./tv.controller");
const { KIDS_MEMBER_GENRES, isKidsRequest } = require("../config/kids");

const { movies } = collections;

// One search box for the whole site: TMDB films and series, plus the members' own movies.

const TYPES = ["all", "film", "series"];
const MEMBER_FIELDS = { title: 1, posterUrl: 1, releaseYear: 1, rating: 1, genre: 1 };

// TMDB result -> card; people and titles without a poster are dropped.
// For kids, only Animation / Family films and Kids / Family series are kept.
const toTitle = (t, type, kids) => {
  if (!t.poster_path) return null;
  if (type === "film" || t.media_type === "movie") return !kids || isKidsFilm(t) ? filmCard(t) : null;
  if (type === "series" || t.media_type === "tv") return !kids || isKidsSeries(t) ? seriesCard(t) : null;
  return null;
};

const searchMembers = (q, limit, kids) =>
  movies
    .find(
      { title: { $regex: escapeRegex(q), $options: "i" }, ...(kids ? { genre: { $in: KIDS_MEMBER_GENRES } } : {}) },
      { projection: MEMBER_FIELDS }
    )
    .sort({ rating: -1 })
    .limit(limit)
    .toArray();

// GET /search?q=&type=all|film|series&page=
// -> { query, results: [film/series cards], members: [movies], page, totalPages, total }
// Members' movies come with page 1 only.
const search = handleTmdb("Error searching", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  const type = TYPES.includes(req.query.type) ? req.query.type : "all";
  const page = pageOf(req);
  const kids = isKidsRequest(req);
  if (!q) return res.send({ query: "", results: [], members: [], page: 1, totalPages: 1, total: 0 });

  const path = { all: "/search/multi", film: "/search/movie", series: "/search/tv" }[type];
  const [data, members] = await Promise.all([
    tmdbGet(path, { query: q, page, include_adult: false }, HOUR),
    page === 1 ? searchMembers(q, 12, kids) : [],
  ]);

  res.send({
    query: q,
    results: (data.results || []).map((t) => toTitle(t, type, kids)).filter(Boolean),
    members,
    page: data.page || page,
    totalPages: Math.min(data.total_pages || 1, 500),
    total: data.total_results || 0,
  });
});

module.exports = { search };
