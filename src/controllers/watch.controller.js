const { tmdbGet, image } = require("../services/tmdb");
const { HOUR, handleTmdb, positiveInt } = require("../utils/tmdbShape");

// Where a film or series can be watched, per country. TMDB gets this from JustWatch,
// who must be credited wherever it's shown.

const PATHS = { film: "/movie", series: "/tv" };
const FALLBACK_COUNTRY = "US"; // when the visitor's country isn't known, e.g. on a local server

// "bd" -> "BD", anything that isn't a two-letter code -> null
const countryCode = (value) => (/^[a-z]{2}$/i.test(String(value || "")) ? String(value).toUpperCase() : null);

// TMDB providers -> [{ id, name, logoUrl }], best known first. A service's "with Ads" plan is
// left out when the service itself is already in the list.
function toServices(providers = []) {
  const names = new Set(providers.map((p) => p.provider_name));
  return [...providers]
    .sort((a, b) => a.display_priority - b.display_priority)
    .filter((p) => {
      const base = p.provider_name.replace(/( standard)? with ads$/i, "");
      return base === p.provider_name || !names.has(base);
    })
    .map((p) => ({ id: p.provider_id, name: p.provider_name, logoUrl: image(p.logo_path, "w92") }));
}

// GET /watch/:type/:id?country=BD  (type: film | series, TMDB id)
// -> { country, countries: [code], link, stream, free, ads, rent, buy }
// Without ?country it's the visitor's own, from the header Vercel adds. `countries` are the
// ones with any service for this title; `link` is the title's TMDB page with links to each service.
const getWatchOptions = handleTmdb("Error fetching where to watch", async (req, res) => {
  const { type } = req.params;
  const id = positiveInt(req.params.id);
  if (!Object.hasOwn(PATHS, type) || !id) return res.status(400).send({ message: "Use /watch/film/:id or /watch/series/:id" });

  const country = countryCode(req.query.country) || countryCode(req.get("x-vercel-ip-country")) || FALLBACK_COUNTRY;
  const { results = {} } = await tmdbGet(`${PATHS[type]}/${id}/watch/providers`, {}, 24 * HOUR);
  const here = results[country] || {};

  res.set("Cache-Control", "private, no-cache"); // the answer depends on where the visitor is
  res.send({
    country,
    countries: Object.keys(results).sort(),
    link: here.link || null,
    stream: toServices(here.flatrate),
    free: toServices(here.free),
    ads: toServices(here.ads),
    rent: toServices(here.rent),
    buy: toServices(here.buy),
  });
});

module.exports = { getWatchOptions };
