// The "advanced filters" of /films/discover and /tv/discover, as TMDB discover params.
// Values that don't make sense are ignored, like an unknown sort.

const ADVANCED_FILTERS = ["year", "minRating", "length", "language"];

const OLDER_BEFORE = 1970; // year=older
const DATE_FIELD = { film: "primary_release_date", series: "first_air_date" };
// Minutes, [from, to]. A series counts by the length of an episode. The first "from" leaves
// out short films and titles without a known length (TMDB has them as 0).
const LENGTHS = {
  film: { short: [40, 89], medium: [90, 120], long: [121] },
  series: { short: [1, 29], medium: [30, 59], long: [60] },
};
// "8 and up" would otherwise fill up with titles a handful of people voted for
const MIN_VOTES = { film: 100, series: 50 };

// "2024" -> that year, "1990s" -> the decade, "older" -> before 1970
function yearRange(value) {
  if (value === "older") return { to: `${OLDER_BEFORE - 1}-12-31` };
  if (/^(19|20)\d0s$/.test(value)) return { from: `${value.slice(0, 4)}-01-01`, to: `${value.slice(0, 3)}9-12-31` };
  if (/^(18|19|20)\d\d$/.test(value)) return { from: `${value}-01-01`, to: `${value}-12-31` };
  return {};
}

// Adds the filters in `query` to the discover `params` of a kind ("film" | "series")
function addFilters(params, query, kind) {
  const date = DATE_FIELD[kind];
  const { from, to } = yearRange(String(query.year || ""));
  if (from) params[`${date}.gte`] = from;
  // "Newest" already stops at today: keep the earlier of the two
  if (to && !(params[`${date}.lte`] < to)) params[`${date}.lte`] = to;

  const minRating = Number(query.minRating);
  if (minRating > 0 && minRating <= 10) {
    params["vote_average.gte"] = minRating;
    params["vote_count.gte"] = Math.max(params["vote_count.gte"] || 0, MIN_VOTES[kind]);
  }

  const length = Object.hasOwn(LENGTHS[kind], String(query.length)) ? LENGTHS[kind][query.length] : null;
  if (length) {
    params["with_runtime.gte"] = length[0];
    if (length[1]) params["with_runtime.lte"] = length[1];
  }

  if (/^[a-z]{2}$/.test(String(query.language || ""))) params.with_original_language = query.language;
  return params;
}

module.exports = { ADVANCED_FILTERS, addFilters };
