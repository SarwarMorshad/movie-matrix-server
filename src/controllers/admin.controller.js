const { collections } = require("../config/db");
const { getAuth } = require("../config/firebase");
const { handle } = require("../utils/http");
const { roleOf, isAdminRole } = require("../middleware/auth");

const { users, movies, reviews, profiles } = collections;

// Admin: everyone with an account, their plan, role and activity, plus roles and bans.
// All routes run after verifyToken + requireAdmin.
//
// Who can do what:
//   admin      -> suspend / restore members
//   superadmin -> also make or remove admins, and suspend / restore admins
//   nobody     -> changes or suspends the super admin, or themselves

const PAGE_SIZE = 20;
const ROLES = ["user", "admin"]; // roles that can be given out here (never superadmin)

// Every Firebase account (the source of truth for who can sign in), 1000 at a time
async function allFirebaseUsers(auth) {
  const out = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    out.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return out;
}

const providerOf = (record) => {
  const ids = (record.providerData || []).map((p) => p.providerId);
  if (ids.includes("google.com")) return "google";
  if (ids.includes("password")) return "password";
  return ids[0] || "unknown";
};

// One row of the admin table
const toRow = (record, dbUser, counts) => {
  const email = record.email?.toLowerCase() || null;
  return {
    uid: record.uid,
    email,
    name: record.displayName || dbUser?.name || null,
    photoURL: record.photoURL || dbUser?.photoURL || null,
    provider: providerOf(record),
    emailVerified: record.emailVerified,
    createdAt: record.metadata.creationTime ? new Date(record.metadata.creationTime) : null,
    lastSignIn: record.metadata.lastSignInTime ? new Date(record.metadata.lastSignInTime) : null,
    role: roleOf(dbUser),
    plan: dbUser?.plan || "free",
    banned: Boolean(dbUser?.banned),
    bannedAt: dbUser?.banned?.at || null,
    banReason: dbUser?.banned?.reason || null,
    moviesAdded: counts.movies[email] || 0,
    reviews: counts.reviews[email] || 0,
    profiles: counts.profiles[record.uid] || 0,
  };
};

// { key: count } from a $group by one field
const countBy = async (collection, field) =>
  Object.fromEntries(
    (await collection.aggregate([{ $group: { _id: `$${field}`, n: { $sum: 1 } } }]).toArray())
      .filter((g) => g._id)
      .map((g) => [String(g._id), g.n])
  );

// GET /admin/users?search=&role=&plan=&status=&page=
// -> { users: [row], total, page, totalPages, summary: { total, admins, banned, paid } }
const listUsers = handle("Error listing users", async (req, res) => {
  const auth = getAuth();
  if (!auth) return res.status(500).send({ message: "Authentication is not configured on the server" });

  const [records, dbUsers, movieCounts, reviewCounts, profileCounts] = await Promise.all([
    allFirebaseUsers(auth),
    users.find({}, { projection: { email: 1, name: 1, photoURL: 1, role: 1, plan: 1, banned: 1 } }).toArray(),
    countBy(movies, "addedBy"),
    countBy(reviews, "userEmail"),
    countBy(profiles, "uid"),
  ]);
  const byEmail = Object.fromEntries(dbUsers.map((u) => [String(u.email).toLowerCase(), u]));
  const lower = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
  const counts = { movies: lower(movieCounts), reviews: lower(reviewCounts), profiles: profileCounts };

  let rows = records.map((r) => toRow(r, byEmail[r.email?.toLowerCase()], counts));
  const summary = {
    total: rows.length,
    admins: rows.filter((r) => isAdminRole(r.role)).length,
    banned: rows.filter((r) => r.banned).length,
    paid: rows.filter((r) => r.plan !== "free").length,
  };

  const search = String(req.query.search || "").trim().toLowerCase().slice(0, 100);
  if (search) rows = rows.filter((r) => r.email?.includes(search) || r.name?.toLowerCase().includes(search));
  if (req.query.role === "admin") rows = rows.filter((r) => isAdminRole(r.role));
  if (req.query.role === "user") rows = rows.filter((r) => r.role === "user");
  if (["free", "pro", "premium"].includes(req.query.plan)) rows = rows.filter((r) => r.plan === req.query.plan);
  if (req.query.status === "banned") rows = rows.filter((r) => r.banned);
  if (req.query.status === "active") rows = rows.filter((r) => !r.banned);

  rows.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0)); // newest first
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), totalPages);

  res.send({ users: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total, page, totalPages, summary });
});

// PATCH /admin/users/:uid { role?: "user" | "admin", banned?: boolean, reason? }
// Banning disables the Firebase account (no new sign-ins) and the API refuses any
// session the person still has. Admins can't change or ban themselves, and the
// last admin can't be removed.
const updateUser = handle("Error updating user", async (req, res) => {
  const auth = getAuth();
  if (!auth) return res.status(500).send({ message: "Authentication is not configured on the server" });

  const { uid } = req.params;
  const { role, banned, reason } = req.body || {};
  if (role === undefined && banned === undefined) return res.status(400).send({ message: "Nothing to change" });
  if (role !== undefined && !ROLES.includes(role)) return res.status(400).send({ message: "Role must be user or admin" });
  if (banned !== undefined && typeof banned !== "boolean") return res.status(400).send({ message: "banned must be true or false" });
  if (uid === req.user.uid) return res.status(400).send({ message: "You can't change your own role or ban yourself" });

  let record;
  try {
    record = await auth.getUser(uid);
  } catch {
    return res.status(404).send({ message: "User not found" });
  }
  const email = record.email?.toLowerCase();
  if (!email) return res.status(400).send({ message: "This account has no email" });

  const current = await users.findOne({ email });
  const targetRole = roleOf(current);
  const iAmSuper = req.user.role === "superadmin";
  if (targetRole === "superadmin") {
    return res.status(403).send({ message: "The super admin can't be changed or suspended" });
  }
  if (role !== undefined && role !== targetRole && !iAmSuper) {
    return res.status(403).send({ message: "Only the super admin can change roles" });
  }
  if (banned !== undefined && targetRole === "admin" && !iAmSuper) {
    return res.status(403).send({ message: "Only the super admin can suspend or restore an admin" });
  }
  const wasAdmin = targetRole === "admin";

  const set = { updatedAt: new Date() };
  const unset = {};
  if (role !== undefined) set.role = role;
  if (banned === true) {
    set.banned = { at: new Date(), by: req.user.email, reason: typeof reason === "string" ? reason.trim().slice(0, 200) || null : null };
    if (wasAdmin) set.role = "user"; // a banned account keeps no admin rights
  }
  if (banned === false) unset.banned = "";

  if (banned !== undefined) await auth.updateUser(uid, { disabled: banned });
  // Ending their current sessions too: refresh tokens stop working at once
  if (banned === true) await auth.revokeRefreshTokens(uid);

  await users.updateOne(
    { email },
    {
      $set: set,
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
      $setOnInsert: { name: record.displayName || null, plan: "free", createdAt: new Date() },
    },
    { upsert: true }
  );

  const counts = { movies: {}, reviews: {}, profiles: {} };
  res.send(toRow(await auth.getUser(uid), await users.findOne({ email }), counts));
});

module.exports = { listUsers, updateUser, allFirebaseUsers };
