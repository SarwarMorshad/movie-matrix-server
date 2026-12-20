const { collections } = require("../config/db");
const { handle } = require("../utils/http");
const { handleTmdb, positiveInt } = require("../utils/tmdbShape");
const { fetchSeason, fetchSeasonNumbers, fetchSeriesCard } = require("./tv.controller");

const { episodes } = collections;

// Episodes a viewer profile has ticked off, one document per profile and series:
//   { _id: "<profileId>-<seriesId>", uid, profileId, seriesId, card, watched: { "1": [1, 2, 3] }, updatedAt }
// The fixed _id keeps it to one document even when two ticks arrive at once.
// Routes run after verifyToken + withProfile.

const NEXT_MAX = 20; // series in the "Next episode" row

const idOf = (req, seriesId) => `${req.profile.id}-${seriesId}`;
const hasAired = (episode) => Boolean(episode.airDate) && episode.airDate <= new Date().toISOString().slice(0, 10);

// GET /episodes/me/:seriesId -> { watched: { "1": [1, 2, 3] } }  (season -> episode numbers)
const getWatched = handle("Error fetching watched episodes", async (req, res) => {
  const seriesId = positiveInt(req.params.seriesId);
  if (!seriesId) return res.status(400).send({ message: "Invalid series id" });
  const found = await episodes.findOne({ _id: idOf(req, seriesId) });
  res.send({ watched: found?.watched || {} });
});

// PUT /episodes/me/:seriesId { season, episode?, watched: true | false } -> { watched }
// Without `episode` it's the whole season. Only episodes that have aired can be ticked off.
const setWatched = handleTmdb("Error saving watched episodes", async (req, res) => {
  const seriesId = positiveInt(req.params.seriesId);
  const { season, episode, watched } = req.body || {};
  const wholeSeason = episode === undefined;
  if (!seriesId || !positiveInt(season) || !(wholeSeason || positiveInt(episode)) || typeof watched !== "boolean") {
    return res.status(400).send({ message: "Send season, watched (true or false) and, for one episode, its number" });
  }

  const _id = idOf(req, seriesId);
  const path = `watched.${Number(season)}`;
  if (watched) {
    const aired = (await fetchSeason(seriesId, Number(season))).episodes.filter(hasAired).map((e) => e.number);
    const numbers = wholeSeason ? aired : aired.filter((n) => n === Number(episode));
    if (!numbers.length) return res.status(400).send({ message: "That episode hasn't aired yet" });
    const card = await fetchSeriesCard(seriesId);
    await episodes.updateOne(
      { _id },
      {
        $addToSet: { [path]: { $each: numbers } },
        $set: { card, updatedAt: new Date() },
        $setOnInsert: { uid: req.user.uid, profileId: req.profile.id, seriesId },
      },
      { upsert: true }
    );
  } else {
    await episodes.updateOne({ _id }, wholeSeason ? { $unset: { [path]: "" } } : { $pull: { [path]: Number(episode) } });
  }

  const saved = await episodes.findOne({ _id });
  res.send({ watched: saved?.watched || {} });
});

// The first aired episode after the furthest one watched, or null when they're up to date.
// Episodes skipped earlier on don't count, so nobody is sent back to them.
async function nextEpisode(seriesId, watched) {
  const started = Object.keys(watched).map(Number).filter((n) => watched[n].length);
  if (!started.length) return null;
  const season = Math.max(...started);
  const furthest = Math.max(...watched[season]);

  for (const number of (await fetchSeasonNumbers(seriesId)).filter((n) => n >= season)) {
    const list = (await fetchSeason(seriesId, number)).episodes.filter((e) => number > season || e.number > furthest);
    if (!list.length) continue; // that season is finished
    const next = list[0];
    return hasAired(next) ? { season: number, episode: next.number, name: next.name, airDate: next.airDate } : null;
  }
  return null;
}

// GET /episodes/me/next -> { items: [{ ...seriesCard, next: { season, episode, name, airDate } }] }
// Series the profile has started, last ticked first, leaving out the ones they're up to date with
const getNextEpisodes = handle("Error fetching next episodes", async (req, res) => {
  const started = await episodes
    .find({ uid: req.user.uid, profileId: req.profile.id })
    .sort({ updatedAt: -1 })
    .limit(NEXT_MAX)
    .toArray();
  const items = await Promise.all(
    started.map(async ({ seriesId, card, watched = {} }) => {
      try {
        const next = await nextEpisode(seriesId, watched);
        return next && { ...card, next };
      } catch (error) {
        console.error("Error finding the next episode:", error.message);
        return null; // one series failing doesn't cost the rest of the row
      }
    })
  );
  res.send({ items: items.filter(Boolean) });
});

module.exports = { getWatched, setWatched, getNextEpisodes };
