const { collections } = require("../config/db");
const { tmdbGet } = require("../services/tmdb");
const { handle } = require("../utils/http");
const { HOUR } = require("../utils/tmdbShape");
const { fetchSeason, toCard } = require("./tv.controller");
const { scope } = require("./watchlist.controller");
const { currentReminders } = require("./release.controller");

const { watchlist, episodes, notificationsSeen } = collections;

// The bell in the navbar. Nothing is stored or sent ahead of time: the list is worked out from
// the profile's My List (new episodes) and its reminders (titles that are now out). Only which
// ones it has seen is saved, one document per profile:
//   { _id: profileId, uid, seen: ["series-1399-s8e6", "film-550-out"] }
// Routes run after verifyToken + withProfile.

const MAX_SERIES = 40; // the ones saved last
const EPISODE_DAYS = 14; // an episode is news for this long
const MAX_SEEN = 200;

const dayOf = (date) => new Date(date).toISOString().slice(0, 10);
const dayAgo = (days) => dayOf(Date.now() - days * 24 * HOUR * 1000);

// New episodes of one saved series, as one notification, or null.
// Only episodes that aired since it was saved and aren't ticked off as watched count.
async function newEpisodes(saved, watched, today) {
  const series = await tmdbGet(`/tv/${saved.tmdbId}`, {}, 24 * HOUR);
  // The details are cached for a day, so the "next" episode may have aired by now
  const next = series.next_episode_to_air;
  const latest = next?.air_date && next.air_date <= today ? next : series.last_episode_to_air;
  const since = [dayAgo(EPISODE_DAYS), dayOf(saved.addedAt || 0)].sort().at(-1);
  if (!latest?.air_date || latest.air_date < since || latest.season_number < 1) return null;

  const season = latest.season_number;
  const fresh = (await fetchSeason(saved.tmdbId, season)).episodes
    .filter((e) => e.airDate && e.airDate >= since && e.airDate <= today && !(watched?.[season] || []).includes(e.number))
    .sort((a, b) => a.number - b.number);
  if (!fresh.length) return null;

  const last = fresh.at(-1);
  const { id, title, posterUrl, backdropUrl } = toCard(series);
  return {
    id: `series-${id}-s${season}e${last.number}`,
    kind: "episodes",
    type: "series",
    titleId: id,
    title,
    posterUrl,
    backdropUrl,
    date: last.airDate,
    season,
    episode: last.number,
    episodeName: last.name,
    count: fresh.length,
  };
}

// GET /notifications/me -> { items: [{ id, kind: "episodes" | "released", type, titleId, title, date, seen, ... }], unseen }
const getNotifications = handle("Error fetching notifications", async (req, res) => {
  const today = dayOf(Date.now());
  const [savedSeries, ticked, reminders, seenDoc] = await Promise.all([
    watchlist.find({ ...scope(req), mediaType: "series" }).sort({ addedAt: -1 }).limit(MAX_SERIES).toArray(),
    episodes.find({ uid: req.user.uid, profileId: req.profile.id }, { projection: { seriesId: 1, watched: 1 } }).toArray(),
    currentReminders(req),
    notificationsSeen.findOne({ _id: req.profile.id }),
  ]);
  const watchedBySeries = new Map(ticked.map((t) => [t.seriesId, t.watched]));

  const episodeNews = (
    await Promise.all(
      savedSeries.map((saved) =>
        newEpisodes(saved, watchedBySeries.get(saved.tmdbId), today).catch((error) => {
          console.error("Error checking for new episodes:", error.message);
          return null; // one series failing doesn't cost the rest of the list
        })
      )
    )
  ).filter(Boolean);

  // A saved series with new episodes doesn't also need "is out now"
  const withEpisodes = new Set(episodeNews.map((n) => n.titleId));
  const released = reminders
    .filter((r) => r.releaseDate && r.releaseDate <= today && !(r.type === "series" && withEpisodes.has(r.id)))
    .map((r) => ({
      id: `${r.type}-${r.id}-out`,
      kind: "released",
      type: r.type,
      titleId: r.id,
      title: r.title,
      posterUrl: r.posterUrl,
      backdropUrl: r.backdropUrl,
      date: r.releaseDate,
    }));

  const seen = new Set(seenDoc?.seen || []);
  const items = [...episodeNews, ...released]
    .map((n) => ({ ...n, seen: seen.has(n.id) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  res.send({ items, unseen: items.filter((n) => !n.seen).length });
});

// POST /notifications/me/seen { ids: ["film-550-out"] } -> { saved: true }
const markSeen = handle("Error saving notifications", async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > MAX_SEEN || !ids.every((id) => typeof id === "string" && /^(film|series)-\d{1,9}-[a-z\d]{1,12}$/.test(id))) {
    return res.status(400).send({ message: "Send the ids of the notifications" });
  }
  const before = (await notificationsSeen.findOne({ _id: req.profile.id }))?.seen || [];
  const seen = [...before.filter((id) => !ids.includes(id)), ...new Set(ids)].slice(-MAX_SEEN);
  await notificationsSeen.updateOne({ _id: req.profile.id }, { $set: { uid: req.user.uid, seen } }, { upsert: true });
  res.send({ saved: true });
});

module.exports = { getNotifications, markSeen };
