const { tmdbGet, image } = require("../services/tmdb");
const { HOUR, handleTmdb, round1, yearOf, pageOf, positiveInt, pickTrailerKey, pickLogoPath, toPage } = require("../utils/tmdbShape");
const { KIDS_MOVIE_RATINGS, KIDS_MOVIE_GENRES, isKidsRequest } = require("../config/kids");
const { addFilters } = require("../utils/discoverFilters");

// Movies from TMDB ("films", to keep them apart from the members' movies in
// MongoDB), reshaped into the simple objects the client uses.

const LISTS = ["trending", "trending_today", "popular", "top_rated", "now_playing", "upcoming"];
const SORTS = { popular: "popularity.desc", rating: "vote_average.desc", newest: "primary_release_date.desc" };

const dateIn = (days) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10);

// Kids profiles (?kids=1): only films rated G or PG in the US
const KIDS_RATED = { certification_country: "US", certification: KIDS_MOVIE_RATINGS.join("|"), include_adult: false };
// Each list for kids, as a discover query. Coming-soon films rarely have a rating yet,
// so that one uses the Animation / Family genres instead.
const KIDS_UPCOMING = {
  with_genres: KIDS_MOVIE_GENRES.join("|"),
  without_genres: "27|53|80", // no Horror, Thriller or Crime
  include_adult: false,
};
const KIDS_LISTS = {
  trending: () => ({ ...KIDS_RATED, sort_by: "popularity.desc" }),
  trending_today: () => ({ ...KIDS_RATED, sort_by: "popularity.desc" }),
  popular: () => ({ ...KIDS_RATED, sort_by: "popularity.desc", "vote_count.gte": 50 }),
  top_rated: () => ({ ...KIDS_RATED, sort_by: "vote_average.desc", "vote_count.gte": 300 }),
  now_playing: () => ({ ...KIDS_RATED, sort_by: "popularity.desc", "primary_release_date.gte": dateIn(-60), "primary_release_date.lte": dateIn(0) }),
  upcoming: () => ({ ...KIDS_UPCOMING, sort_by: "popularity.desc", "primary_release_date.gte": dateIn(1) }),
};
// What limits /releases/upcoming and /releases/new for kids
const kidsQuery = (when) => (when === "upcoming" ? KIDS_UPCOMING : KIDS_RATED);
const isKidsFilm = (m) => (m.genre_ids || []).some((g) => KIDS_MOVIE_GENRES.includes(g));

// One film in a list or row
const toCard = (m) => ({
  id: m.id,
  type: "film",
  title: m.title,
  year: yearOf(m.release_date),
  rating: round1(m.vote_average),
  overview: m.overview || "",
  language: m.original_language || null,
  genreIds: m.genre_ids || (m.genres || []).map((g) => g.id),
  posterUrl: image(m.poster_path, "w500"),
  backdropUrl: image(m.backdrop_path, "w1280"),
});

// GET /films/lists/:list?page=  (trending | trending_today | popular | top_rated | now_playing | upcoming)
const getList = handleTmdb("Error fetching film list", async (req, res) => {
  const { list } = req.params;
  if (!LISTS.includes(list)) return res.status(400).send({ message: `List must be one of: ${LISTS.join(", ")}` });
  if (isKidsRequest(req)) {
    return res.send(toPage(await tmdbGet("/discover/movie", { ...KIDS_LISTS[list](), page: pageOf(req) }, 6 * HOUR), toCard));
  }
  const path = { trending: "/trending/movie/week", trending_today: "/trending/movie/day" }[list] || `/movie/${list}`;
  res.send(toPage(await tmdbGet(path, { page: pageOf(req) }, 6 * HOUR), toCard));
});

// GET /films/genres -> [{ id, name }]
const getGenres = handleTmdb("Error fetching film genres", async (req, res) => {
  const data = await tmdbGet("/genre/movie/list", {}, 7 * 24 * HOUR);
  res.send(data.genres || []);
});

// GET /films/discover?genre=<id>&sort=popular|rating|newest&page=
// &year=2024|1990s|older &minRating= &length=short|medium|long &language=en  (advanced filters, see utils/discoverFilters)
const discover = handleTmdb("Error discovering films", async (req, res) => {
  const params = { page: pageOf(req), sort_by: SORTS[req.query.sort] || SORTS.popular };
  const genre = positiveInt(req.query.genre);
  if (genre) params.with_genres = genre;
  // Without a vote floor, "top rated" fills up with films that have one 10/10 vote
  if (req.query.sort === "rating") params["vote_count.gte"] = 300;
  if (req.query.sort === "newest") {
    params["primary_release_date.lte"] = new Date().toISOString().slice(0, 10);
    params["vote_count.gte"] = 20; // skip near-unknown titles
  }
  addFilters(params, req.query, "film");
  if (isKidsRequest(req)) Object.assign(params, KIDS_RATED);
  res.send(toPage(await tmdbGet("/discover/movie", params, 6 * HOUR), toCard));
});

// GET /films/:id -> full film details with cast, trailer and similar films
const getFilm = handleTmdb("Error fetching film", async (req, res) => {
  const id = positiveInt(req.params.id);
  if (!id) return res.status(400).send({ message: "Invalid film id" });

  const m = await tmdbGet(`/movie/${id}`, { append_to_response: "credits,videos,recommendations,release_dates,images", include_image_language: "en,null" }, 24 * HOUR);

  // US age rating, e.g. "PG-13"
  const usRelease = m.release_dates?.results?.find((r) => r.iso_3166_1 === "US");
  const certification = usRelease?.release_dates?.find((d) => d.certification)?.certification || null;
  const kids = isKidsRequest(req);
  if (kids && !KIDS_MOVIE_RATINGS.includes(certification)) {
    return res.status(403).send({ code: "KIDS_BLOCKED", message: "This title isn't available in a Kids profile" });
  }

  res.send({
    ...toCard(m),
    tagline: m.tagline || "",
    genres: (m.genres || []).map((g) => g.name),
    status: m.status,
    releaseDate: m.release_date || null,
    runtime: m.runtime || null,
    contentRating: certification,
    directors: (m.credits?.crew || []).filter((c) => c.job === "Director").map((c) => c.name),
    countries: (m.production_countries || []).map((c) => c.name),
    voteCount: m.vote_count,
    trailerKey: pickTrailerKey(m.videos?.results), // YouTube video id
    logoUrl: image(pickLogoPath(m.images?.logos), "w500"), // title artwork, or null
    cast: (m.credits?.cast || []).slice(0, 12).map((c) => ({
      id: c.id, // opens /people/:id
      name: c.name,
      character: c.character,
      photoUrl: image(c.profile_path, "w185"),
    })),
    similar: (m.recommendations?.results || [])
      .filter((s) => s.poster_path && (!kids || isKidsFilm(s)))
      .slice(0, 12)
      .map(toCard),
  });
});

// Card details for one film (used when saving a film to My List).
// Throws TmdbError (404 when the film doesn't exist).
const fetchFilmCard = async (id) => toCard(await tmdbGet(`/movie/${id}`, {}, 24 * HOUR));

module.exports = { KIDS_RATED, kidsQuery, getList, getGenres, discover, getFilm, fetchFilmCard, toCard, isKidsFilm };
