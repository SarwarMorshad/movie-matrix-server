const { collections } = require("../config/db");
const { handle } = require("../utils/http");
const { tmdbGet, isConfigured } = require("../services/tmdb");
const { HOUR } = require("../utils/tmdbShape");
const { KIDS_MOVIE_RATINGS, KIDS_TV_RATINGS } = require("../config/kids");
const film = require("./film.controller");
const tv = require("./tv.controller");

const { history, likes } = collections;

// "Because you liked …" and "Because you watched …" rows, from what the profile in use
// liked and opened last. The suggestions are TMDB's own for each title. Runs after
// verifyToken + withProfile.

const ROWS = 3;
const SEEDS = 8; // titles to try, in case some have no suggestions
const MIN_ITEMS = 5; // a shorter row isn't worth showing
const WEEK = 7 * 24 * HOUR;

const KINDS = {
  film: { path: "/movie", toCard: film.toCard },
  series: { path: "/tv", toCard: tv.toCard },
};

const titleKey = (entry) => `${entry.type}-${entry.titleId}`; // of a history or like entry
const sameTitle = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// The TMDB title behind a history or like entry: { type: "film" | "series", id, title }.
// Members' movies have no TMDB id, so they're matched by exact title and year.
async function seedOf({ type, titleId, card, reason }) {
  if (KINDS[type]) return { type, id: titleId, title: card?.title, reason };
  const year = card?.releaseYear;
  if (!card?.title || !year) return null;
  const found = await tmdbGet("/search/movie", { query: card.title, year, include_adult: false }, WEEK);
  const match = (found.results || []).find((m) => sameTitle(m.title, card.title));
  return match ? { type: "film", id: match.id, title: card.title, reason } : null;
}

// Kids profiles: only titles whose US rating is known and allowed. Genres aren't
// enough here, since plenty of animation isn't for children.
async function allowedForKids(type, id) {
  try {
    if (type === "film") {
      const data = await tmdbGet(`/movie/${id}/release_dates`, {}, WEEK);
      const us = data.results?.find((r) => r.iso_3166_1 === "US");
      return KIDS_MOVIE_RATINGS.includes(us?.release_dates?.find((d) => d.certification)?.certification);
    }
    const data = await tmdbGet(`/tv/${id}/content_ratings`, {}, WEEK);
    return KIDS_TV_RATINGS.includes(data.results?.find((r) => r.iso_3166_1 === "US")?.rating);
  } catch {
    return false; // can't tell, so leave it out
  }
}

// { seed, items } for one history or like entry, or null when there's nothing to suggest
async function suggestionsFor(entry, isKids) {
  try {
    const seed = await seedOf(entry);
    if (!seed?.title || (isKids && !(await allowedForKids(seed.type, seed.id)))) return null;
    const { path, toCard } = KINDS[seed.type];
    const data = await tmdbGet(`${path}/${seed.id}/recommendations`, {}, 24 * HOUR);
    let results = (data.results || []).filter((t) => t.poster_path);
    if (isKids) {
      const allowed = await Promise.all(results.map((t) => allowedForKids(seed.type, t.id)));
      results = results.filter((_, i) => allowed[i]);
    }
    return { seed, items: results.map(toCard) };
  } catch (error) {
    console.error("Error fetching suggestions:", error.message);
    return null; // one title failing doesn't cost the other rows
  }
}

// The titles to base rows on: likes and opened titles take turns, each newest first, starting
// with a like. That way old likes don't push out what was opened lately. Disliked titles never count.
function pickSeeds(liked, opened) {
  const rest = opened.filter((h) => !liked.some((l) => titleKey(l) === titleKey(h)));
  const seeds = [];
  for (let i = 0; i < Math.max(liked.length, rest.length) && seeds.length < SEEDS; i++) {
    if (liked[i]) seeds.push({ ...liked[i], reason: "liked" });
    if (rest[i]) seeds.push({ ...rest[i], reason: "watched" });
  }
  return seeds.slice(0, SEEDS);
}

// GET /recommendations/me -> { rows: [{ because: { type, id, title, reason: "liked" | "watched" }, items: [card] }] }
// Up to 3 rows. Titles the profile already opened, liked or disliked are left out, and none
// appears in two rows.
const getRecommendations = handle("Error fetching recommendations", async (req, res) => {
  if (!isConfigured()) return res.send({ rows: [] });

  const own = { uid: req.user.uid, profileId: req.profile.id };
  const [opened, rated] = await Promise.all([
    history.find(own).sort({ viewedAt: -1 }).toArray(),
    likes.find(own).sort({ updatedAt: -1 }).toArray(),
  ]);
  const disliked = new Set(rated.filter((l) => l.value === "dislike").map(titleKey));
  const seeds = pickSeeds(
    rated.filter((l) => l.value === "like"),
    opened.filter((h) => !disliked.has(titleKey(h)))
  );
  const keyOf = (t) => `${t.type}-${t.id}`;
  const used = new Set([...opened, ...rated].map(titleKey));
  const usedSeeds = new Set();
  const rows = [];
  // A few titles at a time, so TMDB isn't asked for more than the rows need
  for (let i = 0; i < seeds.length && rows.length < ROWS; i += ROWS) {
    const batch = seeds.slice(i, i + ROWS);
    const found = (await Promise.all(batch.map((entry) => suggestionsFor(entry, req.profile.isKids)))).filter(Boolean);
    found.forEach((f) => used.add(keyOf(f.seed))); // a members' movie's TMDB twin counts as opened too
    for (const { seed, items } of found) {
      if (rows.length === ROWS) break;
      if (usedSeeds.has(keyOf(seed))) continue; // the same film opened from TMDB and from the members' movies
      usedSeeds.add(keyOf(seed));
      const fresh = items.filter((t) => !used.has(keyOf(t)));
      if (fresh.length < MIN_ITEMS) continue;
      fresh.forEach((t) => used.add(keyOf(t)));
      rows.push({ because: seed, items: fresh });
    }
  }
  res.send({ rows });
});

module.exports = { getRecommendations };
