const { tmdbGet, image } = require("../services/tmdb");
const { HOUR, handleTmdb, round1, yearOf, pageOf, positiveInt, pickTrailerKey, pickLogoPath, toPage: toPageOf } = require("../utils/tmdbShape");
const { KIDS_TV_RATINGS, KIDS_TV_GENRES, KIDS_TV_EXCLUDED_GENRES, isKidsRequest } = require("../config/kids");
const { addFilters } = require("../utils/discoverFilters");

// TV series from TMDB, reshaped into the simple objects the client uses.

const LISTS = ["trending", "trending_today", "popular", "top_rated", "airing_today", "on_the_air"];
const SORTS = { popular: "popularity.desc", rating: "vote_average.desc", newest: "first_air_date.desc" };

const dateIn = (days) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10);

// Kids profiles (?kids=1). TMDB can't filter TV by age rating, so kids rows use the
// Kids and Family genres (minus Crime, Drama, War & Politics); a series page checks
// the real US rating.
const KIDS_GENRES = { with_genres: KIDS_TV_GENRES.join("|"), without_genres: KIDS_TV_EXCLUDED_GENRES.join("|") };
const KIDS_LISTS = {
  trending: () => ({ ...KIDS_GENRES, sort_by: "popularity.desc" }),
  trending_today: () => ({ ...KIDS_GENRES, sort_by: "popularity.desc" }),
  popular: () => ({ ...KIDS_GENRES, sort_by: "popularity.desc", "vote_count.gte": 20 }),
  top_rated: () => ({ ...KIDS_GENRES, sort_by: "vote_average.desc", "vote_count.gte": 100 }),
  airing_today: () => ({ ...KIDS_GENRES, sort_by: "popularity.desc", "air_date.gte": dateIn(0), "air_date.lte": dateIn(0) }),
  on_the_air: () => ({ ...KIDS_GENRES, sort_by: "popularity.desc", "air_date.gte": dateIn(0), "air_date.lte": dateIn(7) }),
};
const kidsQuery = () => KIDS_GENRES; // what limits /releases for kids
const isKidsSeries = (t) => (t.genre_ids || (t.genres || []).map((g) => g.id)).some((g) => KIDS_TV_GENRES.includes(g));

// One series in a list or grid
const toCard = (t) => ({
  id: t.id,
  type: "series",
  title: t.name,
  year: yearOf(t.first_air_date),
  rating: round1(t.vote_average),
  overview: t.overview || "",
  language: t.original_language || null,
  genreIds: t.genre_ids || (t.genres || []).map((g) => g.id),
  posterUrl: image(t.poster_path, "w500"),
  backdropUrl: image(t.backdrop_path, "w1280"),
});

const toPage = (data) => toPageOf(data, toCard);

// GET /tv/lists/:list?page=  (trending | trending_today | popular | top_rated | airing_today | on_the_air)
const getList = handleTmdb("Error fetching TV list", async (req, res) => {
  const { list } = req.params;
  if (!LISTS.includes(list)) return res.status(400).send({ message: `List must be one of: ${LISTS.join(", ")}` });
  if (isKidsRequest(req)) {
    return res.send(toPage(await tmdbGet("/discover/tv", { ...KIDS_LISTS[list](), page: pageOf(req) }, 6 * HOUR)));
  }
  const path = { trending: "/trending/tv/week", trending_today: "/trending/tv/day" }[list] || `/tv/${list}`;
  res.send(toPage(await tmdbGet(path, { page: pageOf(req) }, 6 * HOUR)));
});

// GET /tv/genres -> [{ id, name }]
const getGenres = handleTmdb("Error fetching TV genres", async (req, res) => {
  const data = await tmdbGet("/genre/tv/list", {}, 7 * 24 * HOUR);
  res.send(data.genres || []);
});

// GET /tv/discover?genre=<id>&sort=popular|rating|newest&page=
// &year=2024|1990s|older &minRating= &length=short|medium|long &language=en  (advanced filters, see utils/discoverFilters)
const discover = handleTmdb("Error discovering TV", async (req, res) => {
  const params = { page: pageOf(req), sort_by: SORTS[req.query.sort] || SORTS.popular };
  const genre = positiveInt(req.query.genre);
  if (genre) params.with_genres = genre;
  // Without a vote floor, "top rated" fills up with shows that have one 10/10 vote
  if (req.query.sort === "rating") params["vote_count.gte"] = 200;
  if (req.query.sort === "newest") params["first_air_date.lte"] = new Date().toISOString().slice(0, 10);
  addFilters(params, req.query, "series");
  if (isKidsRequest(req)) {
    // A picked genre AND (Kids or Family)
    params.with_genres = [genre, KIDS_GENRES.with_genres].filter(Boolean).join(",");
    params.without_genres = KIDS_GENRES.without_genres;
  }
  res.send(toPage(await tmdbGet("/discover/tv", params, 6 * HOUR)));
});

// GET /tv/search?q=&page=
const search = handleTmdb("Error searching TV", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (!q) return res.send({ results: [], page: 1, totalPages: 1, total: 0 });
  res.send(toPage(await tmdbGet("/search/tv", { query: q, page: pageOf(req) }, HOUR)));
});

// GET /tv/:id -> full series details with seasons, cast, trailer and similar shows
const getSeries = handleTmdb("Error fetching series", async (req, res) => {
  const id = positiveInt(req.params.id);
  if (!id) return res.status(400).send({ message: "Invalid series id" });

  const t = await tmdbGet(`/tv/${id}`, { append_to_response: "credits,videos,recommendations,content_ratings,images", include_image_language: "en,null" }, 24 * HOUR);

  const usRating = t.content_ratings?.results?.find((r) => r.iso_3166_1 === "US")?.rating || null;
  const kids = isKidsRequest(req);
  // Rated: the rating must be up to TV-PG. Not rated in the US: it must be a Kids / Family show.
  if (kids && (usRating ? !KIDS_TV_RATINGS.includes(usRating) : !isKidsSeries(t))) {
    return res.status(403).send({ code: "KIDS_BLOCKED", message: "This title isn't available in a Kids profile" });
  }

  res.send({
    ...toCard(t),
    tagline: t.tagline || "",
    genres: (t.genres || []).map((g) => g.name),
    status: t.status,
    firstAirDate: t.first_air_date || null,
    lastAirDate: t.last_air_date || null,
    numberOfSeasons: t.number_of_seasons,
    numberOfEpisodes: t.number_of_episodes,
    episodeRuntime: t.episode_run_time?.[0] || null,
    contentRating: usRating,
    networks: (t.networks || []).map((n) => n.name),
    createdBy: (t.created_by || []).map((c) => c.name),
    voteCount: t.vote_count,
    trailerKey: pickTrailerKey(t.videos?.results), // YouTube video id
    logoUrl: image(pickLogoPath(t.images?.logos), "w500"), // title artwork, or null
    seasons: (t.seasons || [])
      .filter((s) => s.season_number > 0 && s.episode_count > 0) // skip "Specials"
      .map((s) => ({
        number: s.season_number,
        name: s.name,
        episodeCount: s.episode_count,
        year: yearOf(s.air_date),
        overview: s.overview || "",
        posterUrl: image(s.poster_path, "w342"),
      })),
    cast: (t.credits?.cast || []).slice(0, 12).map((c) => ({
      id: c.id, // opens /people/:id
      name: c.name,
      character: c.character,
      photoUrl: image(c.profile_path, "w185"),
    })),
    similar: (t.recommendations?.results || [])
      .filter((s) => s.poster_path && (!kids || isKidsSeries(s)))
      .slice(0, 10)
      .map(toCard),
  });
});

// GET /tv/:id/season/:number -> the season's episodes
const getSeason = handleTmdb("Error fetching season", async (req, res) => {
  const id = positiveInt(req.params.id);
  const number = positiveInt(req.params.number);
  if (!id || number === null) return res.status(400).send({ message: "Invalid series or season" });

  res.send(await fetchSeason(id, number));
});

// One season with its episodes. Throws TmdbError (404 when there's no such season).
async function fetchSeason(id, number) {
  const s = await tmdbGet(`/tv/${id}/season/${number}`, {}, 24 * HOUR);
  return {
    number: s.season_number,
    name: s.name,
    overview: s.overview || "",
    year: yearOf(s.air_date),
    posterUrl: image(s.poster_path, "w342"),
    episodes: (s.episodes || []).map((e) => ({
      number: e.episode_number,
      name: e.name,
      overview: e.overview || "",
      airDate: e.air_date || null,
      runtime: e.runtime || null,
      rating: round1(e.vote_average),
      stillUrl: image(e.still_path, "w300"),
    })),
  };
}

// The numbers of a series' seasons, in order, without "Specials"
const fetchSeasonNumbers = async (id) =>
  ((await tmdbGet(`/tv/${id}`, {}, 24 * HOUR)).seasons || [])
    .filter((s) => s.season_number > 0 && s.episode_count > 0)
    .map((s) => s.season_number)
    .sort((a, b) => a - b);

// Card details for one series (used when saving a series to My List).
// Throws TmdbError (404 when the series doesn't exist).
const fetchSeriesCard = async (id) => toCard(await tmdbGet(`/tv/${id}`, {}, 24 * HOUR));

module.exports = { KIDS_GENRES, kidsQuery, getList, getGenres, discover, search, getSeries, getSeason, fetchSeason, fetchSeasonNumbers, fetchSeriesCard, toCard, isKidsSeries };
