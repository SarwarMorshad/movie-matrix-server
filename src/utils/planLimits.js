const { collections } = require("../config/db");
const { limitsFor, PAID_PLANS } = require("../config/plans");

const { users } = collections;

// The signed-in account's plan and what it allows
async function planOf(email) {
  const account = await users.findOne({ email }, { projection: { plan: 1 } });
  const plan = account?.plan || "free";
  return { plan, limits: limitsFor(plan) };
}

const PLAN_NAMES = { free: "Free", ...Object.fromEntries(Object.entries(PAID_PLANS).map(([k, v]) => [k, v.name])) };

// 403 the client shows with an "Upgrade" link: { code: "PLAN_LIMIT", limit, max, plan, message }
const limitReached = (res, { plan, limit, max, what }) =>
  res.status(403).send({
    code: "PLAN_LIMIT",
    limit,
    max,
    plan,
    message: `${PLAN_NAMES[plan] || plan} plan: ${what}. Upgrade your plan for more.`,
  });

module.exports = { planOf, limitReached };
