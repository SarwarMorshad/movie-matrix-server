const { collections } = require("../config/db");
const { getAuth } = require("../config/firebase");
const { PAID_PLANS, PLAN_KEYS } = require("../config/plans");
const { handle, toObjectId } = require("../utils/http");
const { allFirebaseUsers } = require("./admin.controller");

const { users, movies, reviews, watchlist, history } = collections;

// Admin: numbers for the Stats page. Runs after verifyToken + requireAdmin.

const DAY = 24 * 3600 * 1000;
const TOP = 8;
const RANGES = { 30: "day", 90: "week", 365: "month", all: "month" };

// The chart's time slots, oldest first, the last one ending now. All in UTC:
// 30 days -> 30 days, 90 days -> 13 weeks, 365 days -> 12 calendar months.
// `first` (all time) stretches the months back to that date.
function bucketsFor(unit, first = null, now = new Date()) {
  const [y, m, d] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  if (unit === "month") {
    const back = first ? (y - first.getUTCFullYear()) * 12 + m - first.getUTCMonth() + 1 : 0;
    const count = Math.max(12, back);
    return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - count + 1 + i, 1)));
  }
  const tomorrow = Date.UTC(y, m, d + 1);
  const [size, count] = unit === "week" ? [7 * DAY, 13] : [DAY, 30];
  return Array.from({ length: count }, (_, i) => new Date(tomorrow - (count - i) * size));
}

// How many dates fall in each slot: [{ start, count }]
function countInBuckets(dates, starts) {
  const out = starts.map((start) => ({ start, count: 0 }));
  for (const date of dates) {
    for (let i = out.length - 1; i >= 0; i--) {
      if (date >= out[i].start) {
        out[i].count++;
        break;
      }
    }
  }
  return out;
}

// Turns [{ type, id, card, count }] into the top titles. Members' movies are looked
// up again so renamed ones are right and deleted ones are left out.
async function topTitles(groups) {
  const ids = groups.filter((g) => g.type === "movie").map((g) => toObjectId(String(g.id))).filter(Boolean);
  const found = await movies.find({ _id: { $in: ids } }, { projection: { title: 1, posterUrl: 1, releaseYear: 1 } }).toArray();
  const byId = new Map(found.map((m) => [String(m._id), m]));
  return groups
    .map(({ type, id, card, count }) => {
      const info = type === "movie" ? byId.get(String(id)) : card;
      if (!info?.title) return null;
      return { type, id, title: info.title, year: info.year ?? info.releaseYear ?? null, posterUrl: info.posterUrl || null, count };
    })
    .filter(Boolean)
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, TOP);
}

// Times saved to My List since `start` (each profile counts once per title)
const mostSaved = async (start) =>
  topTitles(
    (
      await watchlist
        .aggregate([
          { $match: { addedAt: { $gte: start } } },
          { $group: { _id: { type: { $ifNull: ["$mediaType", "movie"] }, id: { $ifNull: ["$tmdbId", "$movieId"] } }, film: { $last: "$film" }, series: { $last: "$series" }, count: { $sum: 1 } } },
        ])
        .toArray()
    ).map((g) => ({ ...g._id, card: g.film || g.series, count: g.count }))
  );

// Profiles that opened a title since `start` (history keeps one entry per profile and title)
const mostViewed = async (start) =>
  topTitles(
    (
      await history
        .aggregate([
          { $match: { viewedAt: { $gte: start } } },
          { $group: { _id: { type: "$type", id: "$titleId" }, card: { $last: "$card" }, count: { $sum: 1 } } },
        ])
        .toArray()
    ).map((g) => ({ ...g._id, card: g.card, count: g.count }))
  );

// What a running subscription brings in per month, in US cents
const monthlyCents = ({ plan, billing }) => {
  const price = PAID_PLANS[plan]?.price;
  if (!price || !["active", "trialing", "past_due"].includes(billing?.status)) return 0;
  return billing.interval === "yearly" ? price.yearly / 12 : price.monthly;
};

// GET /admin/stats?days=30|90|365|all
// -> { days, unit, now: { accounts, paid, monthlyCents, movies, reviews, plans: [{ plan, count }] },
//      signups: [{ start, count }], saved: [title], viewed: [title] }
// `now` is the current state; signups, saved and viewed cover the chosen period.
const getStats = handle("Error fetching stats", async (req, res) => {
  const auth = getAuth();
  if (!auth) return res.status(500).send({ message: "Authentication is not configured on the server" });

  const days = Object.hasOwn(RANGES, String(req.query.days)) ? String(req.query.days) : "30";
  const unit = RANGES[days];
  const since = days === "all" ? new Date(0) : bucketsFor(unit)[0];

  const [records, dbUsers, movieCount, reviewCount, saved, viewed] = await Promise.all([
    allFirebaseUsers(auth),
    users.find({}, { projection: { email: 1, plan: 1, billing: 1 } }).toArray(),
    movies.countDocuments(),
    reviews.countDocuments(),
    mostSaved(since),
    mostViewed(since),
  ]);

  const joined = records.map((r) => new Date(r.metadata.creationTime));
  const first = days === "all" && joined.length ? new Date(Math.min(...joined)) : null;

  // Same people as the Users page: everyone with a Firebase account
  const byEmail = new Map(dbUsers.map((u) => [String(u.email).toLowerCase(), u]));
  const accounts = records.map((r) => byEmail.get(r.email?.toLowerCase()) || {});
  const planOf = (a) => (PLAN_KEYS.includes(a.plan) ? a.plan : "free");
  const plans = PLAN_KEYS.map((plan) => ({ plan, count: accounts.filter((a) => planOf(a) === plan).length }));

  res.send({
    days,
    unit,
    now: {
      accounts: accounts.length,
      paid: accounts.filter((a) => planOf(a) !== "free").length,
      monthlyCents: Math.round(accounts.reduce((sum, a) => sum + monthlyCents(a), 0)),
      movies: movieCount,
      reviews: reviewCount,
      plans,
    },
    signups: countInBuckets(joined, bucketsFor(unit, first)),
    saved,
    viewed,
  });
});

module.exports = { getStats, bucketsFor, countInBuckets };
