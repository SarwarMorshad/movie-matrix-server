const { collections } = require("../config/db");
const { handle, toObjectId, escapeRegex } = require("../utils/http");
const { isPin, hashPin, pinMatches } = require("../utils/pin");
const { planOf, limitReached } = require("../utils/planLimits");
const { MAX_PROFILES, MAX_PROFILE_NAME, AVATARS, MAX_PIN_ATTEMPTS, PIN_LOCK_MINUTES } = require("../config/profiles");

const { getOrCreatePrimary, createSession, endSessions } = require("../services/profiles");

const { profiles, watchlist, history, likes, reminders, episodes, notificationsSeen } = collections;

// Viewer profiles ("Who's watching?"): up to MAX_PROFILES per account, each with a
// name, an avatar and an optional 4-digit PIN. The first (primary) profile is made
// from the account name and can't be deleted. Always scoped to the caller's uid.

// What the client sees: never the PIN hash
const toProfile = (p) => ({
  id: String(p._id),
  name: p.name,
  avatar: p.avatar,
  isPrimary: Boolean(p.isPrimary),
  isKids: Boolean(p.isKids),
  hasPin: Boolean(p.pinHash),
  createdAt: p.createdAt,
});

const cleanName = (value) => {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!text) return { error: "Give the profile a name" };
  if (text.length > MAX_PROFILE_NAME) return { error: `Profile names can be at most ${MAX_PROFILE_NAME} characters` };
  return { value: text };
};

const cleanAvatar = (value) => (AVATARS.includes(value) ? { value } : { error: "Pick one of the avatars" });

const nameTaken = async (uid, name, exceptId) =>
  Boolean(
    await profiles.findOne({
      uid,
      name: { $regex: `^${escapeRegex(name)}$`, $options: "i" },
      ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    })
  );

// Loads the caller's profile in :id, or sends 400/404 and returns null
async function loadOwnProfile(req, res) {
  const _id = toObjectId(req.params.id);
  if (!_id) {
    res.status(400).send({ message: "Invalid profile id" });
    return null;
  }
  const profile = await profiles.findOne({ _id, uid: req.user.uid });
  if (!profile) {
    res.status(404).send({ message: "Profile not found" });
    return null;
  }
  return profile;
}

// Checks `pin` against a locked profile, counting wrong tries; after MAX_PIN_ATTEMPTS
// the profile is locked for PIN_LOCK_MINUTES. Sends the error itself and returns false.
async function checkPin(profile, pin, res) {
  if (!profile.pinHash) return true;
  if (profile.pinLockedUntil && profile.pinLockedUntil > new Date()) {
    res.status(429).send({ code: "PIN_LOCKED", message: `Too many wrong PINs. Try again in a few minutes.` });
    return false;
  }
  if (pinMatches(pin, profile.pinHash)) {
    if (profile.failedPins) await profiles.updateOne({ _id: profile._id }, { $set: { failedPins: 0, pinLockedUntil: null } });
    return true;
  }
  const failed = (profile.failedPins || 0) + 1;
  const lock = failed >= MAX_PIN_ATTEMPTS;
  await profiles.updateOne(
    { _id: profile._id },
    { $set: lock ? { failedPins: 0, pinLockedUntil: new Date(Date.now() + PIN_LOCK_MINUTES * 60 * 1000) } : { failedPins: failed } }
  );
  res.status(lock ? 429 : 403).send({
    code: lock ? "PIN_LOCKED" : "WRONG_PIN",
    message: lock ? "Too many wrong PINs. Try again in a few minutes." : "That PIN isn't right",
  });
  return false;
}

// GET /profiles -> [profile], oldest first. Creates the primary profile on first use.
const listProfiles = handle("Error fetching profiles", async (req, res) => {
  const { uid } = req.user;
  let list = await profiles.find({ uid }).sort({ createdAt: 1 }).toArray();
  if (!list.length) {
    await getOrCreatePrimary(req.user);
    list = await profiles.find({ uid }).sort({ createdAt: 1 }).toArray();
  }
  res.send(list.map(toProfile));
});

// POST /profiles { name, avatar, pin?, isKids? }
const createProfile = handle("Error creating profile", async (req, res) => {
  const { uid } = req.user;
  if ((await profiles.countDocuments({ uid })) >= MAX_PROFILES) {
    return res.status(409).send({ code: "PROFILE_LIMIT", message: `You can have up to ${MAX_PROFILES} profiles` });
  }
  const { plan, limits } = await planOf(req.user.email);
  if ((await profiles.countDocuments({ uid })) >= limits.profiles) {
    return limitReached(res, { plan, limit: "profiles", max: limits.profiles, what: limits.profiles === 1 ? "1 profile" : `up to ${limits.profiles} profiles` });
  }
  if (req.body.isKids === true && !limits.kids) {
    return limitReached(res, { plan, limit: "kids", max: 0, what: "no Kids profiles" });
  }
  const name = cleanName(req.body.name);
  if (name.error) return res.status(400).send({ message: name.error });
  const avatar = cleanAvatar(req.body.avatar);
  if (avatar.error) return res.status(400).send({ message: avatar.error });
  if (req.body.pin != null && !isPin(req.body.pin)) return res.status(400).send({ message: "A PIN is 4 digits" });
  if (await nameTaken(uid, name.value)) return res.status(409).send({ message: "You already have a profile with that name" });

  const profile = {
    uid,
    name: name.value,
    avatar: avatar.value,
    isPrimary: false,
    isKids: req.body.isKids === true,
    pinHash: req.body.pin ? hashPin(req.body.pin) : null,
    createdAt: new Date(),
  };
  const { insertedId } = await profiles.insertOne(profile);
  res.status(201).send(toProfile({ ...profile, _id: insertedId }));
});

// PATCH /profiles/:id { name?, avatar?, isKids?, pin?, removePin?, currentPin? }
// Changing or removing the PIN of a locked profile needs its current PIN.
const updateProfile = handle("Error updating profile", async (req, res) => {
  const profile = await loadOwnProfile(req, res);
  if (!profile) return;
  const { name, avatar, isKids, pin, removePin, currentPin } = req.body;
  const changes = {};

  if (isKids !== undefined) {
    if (typeof isKids !== "boolean") return res.status(400).send({ message: "isKids must be true or false" });
    if (isKids && profile.isPrimary) return res.status(400).send({ message: "The main profile can't be a Kids profile" });
    if (isKids && !profile.isKids) {
      const { plan, limits } = await planOf(req.user.email);
      if (!limits.kids) return limitReached(res, { plan, limit: "kids", max: 0, what: "no Kids profiles" });
    }
    changes.isKids = isKids;
  }

  if (name !== undefined) {
    const clean = cleanName(name);
    if (clean.error) return res.status(400).send({ message: clean.error });
    if (await nameTaken(req.user.uid, clean.value, profile._id)) {
      return res.status(409).send({ message: "You already have a profile with that name" });
    }
    changes.name = clean.value;
  }
  if (avatar !== undefined) {
    const clean = cleanAvatar(avatar);
    if (clean.error) return res.status(400).send({ message: clean.error });
    changes.avatar = clean.value;
  }
  if (pin !== undefined || removePin) {
    if (!(await checkPin(profile, currentPin, res))) return;
    if (removePin) changes.pinHash = null;
    else if (!isPin(pin)) return res.status(400).send({ message: "A PIN is 4 digits" });
    else changes.pinHash = hashPin(pin);
    changes.failedPins = 0;
    changes.pinLockedUntil = null;
  }
  if (!Object.keys(changes).length) return res.status(400).send({ message: "Nothing to change" });

  await profiles.updateOne({ _id: profile._id }, { $set: { ...changes, updatedAt: new Date() } });
  // A new or removed PIN signs every device out of the profile; with a new PIN this
  // device (which just proved the old one) gets a fresh token so it stays unlocked
  let token;
  if ("pinHash" in changes) {
    await endSessions(profile._id);
    if (changes.pinHash) token = await createSession(profile);
  }
  res.send({ ...toProfile({ ...profile, ...changes }), ...(token ? { token } : {}) });
});

// DELETE /profiles/:id { currentPin? } — not the primary profile
const deleteProfile = handle("Error deleting profile", async (req, res) => {
  const profile = await loadOwnProfile(req, res);
  if (!profile) return;
  if (profile.isPrimary) return res.status(400).send({ message: "The main profile can't be deleted" });
  if (!(await checkPin(profile, req.body?.currentPin, res))) return;
  await profiles.deleteOne({ _id: profile._id });
  // Its list, history, likes, reminders, watched episodes and unlocked devices go with it
  await Promise.all([
    watchlist.deleteMany({ profileId: profile._id }),
    history.deleteMany({ profileId: profile._id }),
    likes.deleteMany({ profileId: profile._id }),
    reminders.deleteMany({ profileId: profile._id }),
    notificationsSeen.deleteOne({ _id: profile._id }),
    episodes.deleteMany({ profileId: profile._id }),
    endSessions(profile._id),
  ]);
  res.send({ deleted: true });
});

// POST /profiles/:id/unlock { pin } -> { unlocked: true, token? }
// For a PIN-locked profile, `token` goes in the X-Profile-Token header from then on.
const unlockProfile = handle("Error unlocking profile", async (req, res) => {
  const profile = await loadOwnProfile(req, res);
  if (!profile) return;
  if (!(await checkPin(profile, req.body?.pin, res))) return;
  res.send({ unlocked: true, ...(profile.pinHash ? { token: await createSession(profile) } : {}) });
});

// POST /profiles/:id/reset-pin { pin? } -> profile, plus `token` when a new PIN is set
// For a forgotten PIN: no current PIN needed, but the route requires a recent sign-in.
// Without `pin` the lock is removed.
const resetPin = handle("Error resetting the PIN", async (req, res) => {
  const profile = await loadOwnProfile(req, res);
  if (!profile) return;
  const pin = req.body?.pin;
  if (pin != null && !isPin(pin)) return res.status(400).send({ message: "A PIN is 4 digits" });

  const changes = { pinHash: pin ? hashPin(pin) : null, failedPins: 0, pinLockedUntil: null, updatedAt: new Date() };
  await profiles.updateOne({ _id: profile._id }, { $set: changes });
  // Every device has to enter the new PIN, except this one
  await endSessions(profile._id);
  const token = pin ? await createSession(profile) : null;
  res.send({ ...toProfile({ ...profile, ...changes }), ...(token ? { token } : {}) });
});

module.exports = { listProfiles, createProfile, updateProfile, deleteProfile, unlockProfile, resetPin };
