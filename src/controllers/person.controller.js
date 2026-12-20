const { tmdbGet, image } = require("../services/tmdb");
const { HOUR, handleTmdb, positiveInt } = require("../utils/tmdbShape");
const { KIDS_TV_EXCLUDED_GENRES, isKidsRequest } = require("../config/kids");
const film = require("./film.controller");
const tv = require("./tv.controller");

// People from TMDB: an actor's photo, biography and other films and series.

const KNOWN_FOR = 12;
const KIDS_PAGES = 3; // discover pages (20 films each) checked for a Kids profile
const CREW_JOBS = ["Director", "Creator"]; // the jobs behind the camera worth listing
const NEWS_AND_TALK = [10763, 10767]; // TV genres
const DOCUMENTARY = 99;

// On screen as themselves: interviews, award nights, archive footage, documentaries about them.
// Takes a merged credit, so directing a documentary they also appear in still counts as work.
const SELF = /^(self|himself|herself|themselves)\b/i;
const isAsThemselves = ({ role, genre_ids: genres = [] }) => {
  const roles = role ? role.split(" · ") : [];
  if (roles.some((r) => CREW_JOBS.includes(r))) return false;
  if (genres.some((g) => NEWS_AND_TALK.includes(g))) return true;
  return roles.length ? roles.every((r) => SELF.test(r)) : genres.includes(DOCUMENTARY);
};

// One entry per title with everything the person did on it: { ...credit, role: "Tyler Durden · Director" }
function mergeCredits({ cast = [], crew = [] } = {}) {
  const byTitle = new Map();
  const add = (credit, role) => {
    if (credit.adult || !credit.poster_path) return;
    const key = `${credit.media_type}-${credit.id}`;
    const entry = byTitle.get(key) || { credit, roles: new Set() };
    if (role) entry.roles.add(role);
    byTitle.set(key, entry);
  };
  cast.forEach((c) => add(c, c.character));
  crew.filter((c) => CREW_JOBS.includes(c.job)).forEach((c) => add(c, c.job));
  return [...byTitle.values()].map(({ credit, roles }) => ({ ...credit, role: [...roles].join(" · ") || null }));
}

// Kids profiles: the person's films rated G or PG, as a set of TMDB ids
async function kidsFilmIds(personId) {
  const pageOf = (page) => tmdbGet("/discover/movie", { ...film.KIDS_RATED, with_people: personId, page }, 24 * HOUR);
  const first = await pageOf(1);
  const more = Math.min(first.total_pages || 1, KIDS_PAGES) - 1;
  const pages = [first, ...(await Promise.all(Array.from({ length: more }, (_, i) => pageOf(i + 2))))];
  return new Set(pages.flatMap((p) => p.results || []).map((m) => m.id));
}
const isKidsShow = (t) => tv.isKidsSeries(t) && !(t.genre_ids || []).some((g) => KIDS_TV_EXCLUDED_GENRES.includes(g));

// Newest first, titles without a date last
const dateOf = (c) => c.release_date || c.first_air_date || "";
const newestFirst = (a, b) => dateOf(b).localeCompare(dateOf(a));
const withRole = (toCard) => (c) => ({ ...toCard(c), role: c.role });
const filmCard = withRole(film.toCard);
const seriesCard = withRole(tv.toCard);

// GET /people/:id
// -> { id, name, photoUrl, job, biography, birthday, deathday, birthplace,
//      knownFor: [card], films: [card], series: [card] }   each card also has `role`
const getPerson = handleTmdb("Error fetching person", async (req, res) => {
  const id = positiveInt(req.params.id);
  if (!id) return res.status(400).send({ message: "Invalid person id" });

  const p = await tmdbGet(`/person/${id}`, { append_to_response: "combined_credits" }, 24 * HOUR);
  if (p.adult) return res.status(404).send({ message: "Not found" });

  const all = mergeCredits(p.combined_credits);
  // These would bury the real roles; kept only for people with nothing else, such as TV hosts
  const work = all.filter((c) => !isAsThemselves(c));
  const credits = work.length ? work : all;
  let films = credits.filter((c) => c.media_type === "movie");
  let series = credits.filter((c) => c.media_type === "tv");

  if (isKidsRequest(req)) {
    const allowed = films.length ? await kidsFilmIds(id) : new Set();
    films = films.filter((c) => allowed.has(c.id));
    series = series.filter(isKidsShow);
  }

  res.send({
    id: p.id,
    name: p.name,
    photoUrl: image(p.profile_path, "h632"),
    job: p.known_for_department || null, // e.g. "Acting"
    biography: p.biography || "",
    birthday: p.birthday || null,
    deathday: p.deathday || null,
    birthplace: p.place_of_birth || null,
    knownFor: [...films, ...series]
      .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))
      .slice(0, KNOWN_FOR)
      .map((c) => (c.media_type === "tv" ? seriesCard(c) : filmCard(c))),
    films: films.sort(newestFirst).map(filmCard),
    series: series.sort(newestFirst).map(seriesCard),
  });
});

module.exports = { getPerson };
