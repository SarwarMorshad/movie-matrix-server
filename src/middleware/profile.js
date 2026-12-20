const { collections } = require("../config/db");
const { toObjectId } = require("../utils/http");
const { getOrCreatePrimary, hasSession } = require("../services/profiles");

const { profiles } = collections;

// Use after verifyToken on routes whose data belongs to one viewer profile
// (My List, viewing history, likes, reminders, watched episodes). The client sends:
//   X-Profile-Id     the profile in use (missing = the main profile, for older clients)
//   X-Profile-Token  for a PIN-locked profile: the token from POST /profiles/:id/unlock
// Sets req.profile = { id, isPrimary, isKids }.
async function withProfile(req, res, next) {
  try {
    const header = req.get("x-profile-id");
    let profile;
    if (!header) {
      profile = await getOrCreatePrimary(req.user);
    } else {
      const _id = toObjectId(header);
      profile = _id && (await profiles.findOne({ _id, uid: req.user.uid }));
      if (!profile) return res.status(403).send({ code: "PROFILE_NOT_FOUND", message: "That profile isn't on this account" });
    }

    if (profile.pinHash && !(await hasSession(profile, req.get("x-profile-token")))) {
      return res.status(403).send({ code: "PROFILE_LOCKED", message: "Enter this profile's PIN to continue" });
    }

    req.profile = { id: profile._id, isPrimary: Boolean(profile.isPrimary), isKids: Boolean(profile.isKids) };
    next();
  } catch (error) {
    console.error("Error checking profile:", error);
    res.status(500).send({ message: "Error checking profile" });
  }
}

module.exports = { withProfile };
