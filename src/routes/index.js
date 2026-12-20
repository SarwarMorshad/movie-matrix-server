// Every API endpoint, in one place. Handlers live in src/controllers.
//
// Access:  public       – anyone
//          verifyToken  – logged-in user (Firebase ID token)
//          owner checks for movies/reviews happen inside the controllers

const express = require("express");
const { verifyToken, verifyTokenAllowUnverified, optionalUser, requireRecentSignIn, requireAdmin } = require("../middleware/auth");
const { withProfile } = require("../middleware/profile");
const { advancedFilters } = require("../middleware/plan");

const stats = require("../controllers/stats.controller");
const movie = require("../controllers/movie.controller");
const review = require("../controllers/review.controller");
const watchlist = require("../controllers/watchlist.controller");
const user = require("../controllers/user.controller");
const tv = require("../controllers/tv.controller");
const film = require("../controllers/film.controller");
const person = require("../controllers/person.controller");
const watch = require("../controllers/watch.controller");
const search = require("../controllers/search.controller");
const profile = require("../controllers/profile.controller");
const history = require("../controllers/history.controller");
const like = require("../controllers/like.controller");
const release = require("../controllers/release.controller");
const notification = require("../controllers/notification.controller");
const episode = require("../controllers/episode.controller");
const recommendation = require("../controllers/recommendation.controller");
const billing = require("../controllers/billing.controller");
const admin = require("../controllers/admin.controller");
const adminContent = require("../controllers/adminContent.controller");
const adminStats = require("../controllers/adminStats.controller");

const router = express.Router();

// ---------- Health & stats ----------
router.get("/", stats.healthCheck);
router.get("/keep-alive", stats.keepAlive);
router.get("/stats/movies-count", stats.getMoviesCount);
router.get("/stats/users-count", stats.getUsersCount);
router.get("/stats/reviews-count", stats.getReviewsCount);
router.get("/stats/genres", stats.getGenreCounts);
router.get("/stats/languages", stats.getLanguageCounts);

// ---------- Movies ----------
router.get("/movies", movie.getAllMovies);
router.get("/movies-top-rated", movie.getTopRatedMovies); // ?limit=N, default 5
router.get("/movies-recent", movie.getRecentMovies); // ?limit=N, default 6
router.get("/movies-browse", movie.browseMovies); // ?search&genre&language&minRating&sort&page&limit
router.get("/movies/:id", movie.getMovieById);
router.get("/my-movies", verifyToken, movie.getMyMovies);
router.post("/movies", verifyToken, movie.createMovie);
router.put("/movies/:id", verifyToken, movie.updateMovie); // owner or admin
router.delete("/movies/:id", verifyToken, movie.deleteMovie); // owner or admin

// ---------- Reviews ----------
router.get("/reviews/:movieId", review.getMovieReviews); // a member's movie
router.get("/reviews/:type/:id", optionalUser, review.getTitleReviews); // type: film | series (TMDB id)
router.get("/my-reviews", verifyToken, review.getMyReviews);
router.post("/reviews", verifyToken, review.createReview); // { movieId } or { type, tmdbId }, plus { rating, comment? }
router.put("/reviews/:id", verifyToken, review.updateReview); // owner or admin
router.delete("/reviews/:id", verifyToken, review.deleteReview); // owner or admin

// ---------- Watchlist / My List (the profile in use: X-Profile-Id, + X-Profile-Token if PIN-locked) ----------
router.get("/watchlist/me", verifyToken, withProfile, watchlist.getWatchlist); // saved movies only
router.get("/watchlist/me/all", verifyToken, withProfile, watchlist.getMyList); // movies + series, newest first
router.post("/watchlist", verifyToken, withProfile, watchlist.addToWatchlist); // { movieId }
router.delete("/watchlist/me/:movieId", verifyToken, withProfile, watchlist.removeFromWatchlist);
router.post("/watchlist/series", verifyToken, withProfile, watchlist.addSeriesToList); // { seriesId } (TMDB id)
router.delete("/watchlist/me/series/:seriesId", verifyToken, withProfile, watchlist.removeSeriesFromList);
router.post("/watchlist/films", verifyToken, withProfile, watchlist.addFilmToList); // { filmId } (TMDB id)
router.delete("/watchlist/me/films/:filmId", verifyToken, withProfile, watchlist.removeFilmFromList);
router.get("/stats/watchlist-count/me", verifyToken, withProfile, watchlist.getWatchlistCount);

// ---------- TV series (from TMDB, cached in MongoDB) ----------
router.get("/tv/lists/:list", tv.getList); // trending | trending_today | popular | top_rated | airing_today | on_the_air; ?page
router.get("/tv/genres", tv.getGenres);
router.get("/tv/discover", advancedFilters, tv.discover); // ?genre=<id>&sort=popular|rating|newest&page, plus year, minRating, length, language (Pro and Premium)
router.get("/tv/search", tv.search); // ?q=&page
router.get("/tv/:id", tv.getSeries);
router.get("/tv/:id/season/:number", tv.getSeason);

// ---------- Films (movies from TMDB, cached in MongoDB) ----------
router.get("/films/lists/:list", film.getList); // trending | trending_today | popular | top_rated | now_playing | upcoming; ?page
router.get("/films/genres", film.getGenres);
router.get("/films/discover", advancedFilters, film.discover); // same as /tv/discover
router.get("/films/:id", film.getFilm);

// ---------- People (actors, from TMDB) ----------
router.get("/people/:id", person.getPerson); // photo, biography, films and series

// ---------- Where to watch (TMDB, data by JustWatch) ----------
router.get("/watch/:type/:id", watch.getWatchOptions); // type: film | series; ?country=BD, else the visitor's own

// ---------- Home hero ----------
router.get("/hero", adminContent.getHero); // admin-picked titles, [] = use trending (always [] for ?kids=1)

// ---------- Search (films + series from TMDB, and members' movies) ----------
router.get("/search", search.search); // ?q=&type=all|film|series&page

// ---------- Viewer profiles ("Who's watching?"), always the logged-in account's own ----------
router.get("/profiles", verifyToken, profile.listProfiles); // creates the main profile on first use
router.post("/profiles", verifyToken, profile.createProfile); // { name, avatar, pin?, isKids? } — up to 5
router.patch("/profiles/:id", verifyToken, profile.updateProfile); // { name?, avatar?, isKids?, pin?, removePin?, currentPin? }
router.delete("/profiles/:id", verifyToken, profile.deleteProfile); // { currentPin? } — not the main profile
router.post("/profiles/:id/unlock", verifyToken, profile.unlockProfile); // { pin } -> { unlocked, token? }
router.post("/profiles/:id/reset-pin", verifyToken, requireRecentSignIn, profile.resetPin); // { pin? } forgotten PIN: set a new one, or none to remove the lock

// ---------- Viewing history ("Continue watching"), per profile ----------
router.get("/history/me", verifyToken, withProfile, history.getHistory); // ?limit=  newest first
router.post("/history", verifyToken, withProfile, history.recordView); // { type: film | series | movie, id }
router.delete("/history/me", verifyToken, withProfile, history.clearHistory);
router.delete("/history/me/:type/:id", verifyToken, withProfile, history.removeView);
router.get("/recommendations/me", verifyToken, withProfile, recommendation.getRecommendations); // "Because you liked / watched …" rows
router.get("/surprise/me", verifyToken, withProfile, recommendation.getSurprise); // ?skip=film-1,series-2  one random title to suit the profile

// ---------- Like / dislike, per profile ----------
router.get("/likes/me/:type/:id", verifyToken, withProfile, like.getLike); // type: film | series | movie -> { value }
router.put("/likes", verifyToken, withProfile, like.setLike); // { type, id, value: like | dislike | null }

// ---------- New & upcoming, and "Remind me" per profile ----------
router.get("/releases/:when", release.getReleases); // when: upcoming | new -> films and series by date
router.get("/reminders/me", verifyToken, withProfile, release.getReminders); // soonest first
router.post("/reminders", verifyToken, withProfile, release.addReminder); // { type: film | series, id }
router.delete("/reminders/me/:type/:id", verifyToken, withProfile, release.removeReminder);

// ---------- Notifications (the bell), per profile ----------
router.get("/notifications/me", verifyToken, withProfile, notification.getNotifications); // new episodes of saved series, reminders that are out
router.post("/notifications/me/seen", verifyToken, withProfile, notification.markSeen); // { ids }

// ---------- Watched episodes, per profile ----------
router.get("/episodes/me/next", verifyToken, withProfile, episode.getNextEpisodes); // the next episode of each series they've started
router.get("/episodes/me/:seriesId", verifyToken, withProfile, episode.getWatched); // -> { watched: { season: [episode] } }
router.put("/episodes/me/:seriesId", verifyToken, withProfile, episode.setWatched); // { season, episode?, watched }; no episode = whole season

// ---------- Billing (Stripe Checkout, test mode) ----------
router.post("/billing/checkout", verifyToken, billing.createCheckout); // { plan: pro | premium, interval: monthly | yearly } -> { url }
router.get("/billing/checkout/:sessionId", verifyToken, billing.confirmCheckout); // after paying -> { plan, interval }
router.post("/billing/portal", verifyToken, billing.openPortal); // -> { url } of Stripe's Customer Portal
router.post("/billing/sync", verifyToken, billing.syncBilling); // after the portal -> { plan, limits, billing }

// ---------- Admin (admins only) ----------
router.get("/admin/users", verifyToken, requireAdmin, admin.listUsers); // ?search=&role=&plan=&status=active|banned&page=
router.patch("/admin/users/:uid", verifyToken, requireAdmin, admin.updateUser); // { role?, banned?, reason? }
router.get("/admin/reviews", verifyToken, requireAdmin, adminContent.listReviews); // ?search=&status=visible|hidden&page=
router.patch("/admin/reviews/:id", verifyToken, requireAdmin, adminContent.setReviewHidden); // { hidden }
router.get("/admin/movies", verifyToken, requireAdmin, adminContent.listMovies); // ?search=&sort=newest|oldest|title|rating|reviews&page=
router.get("/admin/stats", verifyToken, requireAdmin, adminStats.getStats); // ?days=30|90|365|all
router.get("/admin/hero", verifyToken, requireAdmin, adminContent.getHeroPicks);
router.put("/admin/hero", verifyToken, requireAdmin, adminContent.saveHeroPicks); // { items: [{ type: film | series, id }] }, up to 6

// ---------- Users ----------
router.post("/users", verifyTokenAllowUnverified, user.saveUser); // allowed before the email is verified
router.get("/users/me", verifyToken, user.getMe);
router.patch("/users/me", verifyToken, user.updateMe); // { name?, photoURL? }

module.exports = router;
