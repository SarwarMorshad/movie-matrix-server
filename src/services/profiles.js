const crypto = require("crypto");
const { collections } = require("../config/db");
const { AVATARS, MAX_PROFILE_NAME } = require("../config/profiles");

const { profiles, profileSessions, users } = collections;

// How long a PIN-locked profile stays unlocked on a device after its PIN is entered
const SESSION_DAYS = 30;

let sessionIndexReady;
const ensureSessionIndex = () => {
  // Sessions delete themselves once expiresAt has passed
  sessionIndexReady ??= profileSessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {});
  return sessionIndexReady;
};

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

// The account's main profile, created from the account name the first time it's needed.
// Upsert, so two requests at once can't create two.
async function getOrCreatePrimary(user) {
  const existing = await profiles.findOne({ uid: user.uid, isPrimary: true });
  if (existing) return existing;
  const account = await users.findOne({ email: user.email });
  const fromAccount = (account?.name || user.name || user.email?.split("@")[0] || "Me").trim();
  await profiles.updateOne(
    { uid: user.uid, isPrimary: true },
    {
      $setOnInsert: {
        name: fromAccount.split(" ")[0].slice(0, MAX_PROFILE_NAME) || "Me",
        avatar: AVATARS[0],
        pinHash: null,
        createdAt: new Date(),
      },
    },
    { upsert: true }
  );
  return profiles.findOne({ uid: user.uid, isPrimary: true });
}

// After the right PIN: a random token proving this device unlocked the profile.
// Only its hash is stored.
async function createSession(profile) {
  await ensureSessionIndex();
  const token = crypto.randomBytes(32).toString("hex");
  await profileSessions.insertOne({
    tokenHash: hashToken(token),
    profileId: profile._id,
    uid: profile.uid,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000),
  });
  return token;
}

async function hasSession(profile, token) {
  if (typeof token !== "string" || token.length !== 64) return false;
  return Boolean(
    await profileSessions.findOne({
      tokenHash: hashToken(token),
      profileId: profile._id,
      uid: profile.uid,
      expiresAt: { $gt: new Date() },
    })
  );
}

// Changing or removing a PIN (or deleting the profile) signs every device out of it
const endSessions = (profileId) => profileSessions.deleteMany({ profileId });

module.exports = { getOrCreatePrimary, createSession, hasSession, endSessions };
