// Paid plans and their prices, in US cents. The server only ever charges these:
// the client's prices are for display. Must match the client's src/config/plans.js.
const PAID_PLANS = {
  pro: { name: "Pro", price: { monthly: 999, yearly: 9999 } },
  premium: { name: "Premium", price: { monthly: 1999, yearly: 19999 } },
};
const PLAN_KEYS = ["free", ...Object.keys(PAID_PLANS)];
const INTERVALS = { monthly: "month", yearly: "year" };

// Where Stripe may send people back to after checkout (the client's address)
const CLIENT_URLS = (process.env.CLIENT_URLS || "http://localhost:5173,https://moviematrixbyshovon.netlify.app")
  .split(",")
  .map((u) => u.trim().replace(/\/$/, ""))
  .filter(Boolean);

module.exports = { PAID_PLANS, PLAN_KEYS, INTERVALS, CLIENT_URLS };

// What each plan allows (Infinity = no limit). Shown on the client's Plans page.
const PLAN_LIMITS = {
  free: { myList: 50, movies: 10, profiles: 1, kids: false, filters: false },
  pro: { myList: Infinity, movies: Infinity, profiles: 2, kids: true, filters: true },
  premium: { myList: Infinity, movies: Infinity, profiles: 5, kids: true, filters: true },
};
const limitsFor = (plan) => PLAN_LIMITS[plan] || PLAN_LIMITS.free;

module.exports.PLAN_LIMITS = PLAN_LIMITS;
module.exports.limitsFor = limitsFor;
