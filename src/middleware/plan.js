const { verifyToken } = require("./auth");
const { planOf, limitReached } = require("../utils/planLimits");
const { ADVANCED_FILTERS } = require("../utils/discoverFilters");

// For the public discover routes: the advanced filters need a signed-in account whose plan
// has them. Requests without any of them go straight on.
function advancedFilters(req, res, next) {
  if (!ADVANCED_FILTERS.some((name) => req.query[name])) return next();
  return verifyToken(req, res, async () => {
    try {
      const { plan, limits } = await planOf(req.user.email);
      if (!limits.filters) return limitReached(res, { plan, limit: "filters", max: 0, what: "no advanced filters" });
    } catch (error) {
      console.error("Error checking the plan:", error);
      return res.status(500).send({ message: "Couldn't check your plan, please try again" });
    }
    next();
  });
}

module.exports = { advancedFilters };
