const { getAuth } = require("../config/firebase");
const { collections } = require("../config/db");
const { VERIFICATION_REQUIRED_SINCE, RECENT_SIGN_IN_MINUTES } = require("../config/auth");

// Roles: "user", "admin" (manages members) and "superadmin" (the owner: also
// manages admins, and can't be changed or banned by anyone through the API).
const ROLE_NAMES = ["user", "admin", "superadmin"];
const roleOf = (dbUser) => (ROLE_NAMES.includes(dbUser?.role) ? dbUser.role : "user");
const isAdminRole = (role) => role === "admin" || role === "superadmin";

// Email/password accounts must have verified their email, unless they were
// created before VERIFICATION_REQUIRED_SINCE. Google and other providers
// already verify emails themselves.
async function hasVerifiedEmail(auth, decoded) {
  if (decoded.firebase?.sign_in_provider !== "password" || decoded.email_verified) return true;
  const record = await auth.getUser(decoded.uid); // only for unverified password accounts
  return new Date(record.metadata.creationTime) < VERIFICATION_REQUIRED_SINCE;
}

// Requires a valid Firebase ID token in "Authorization: Bearer <token>" from
// an account with a verified email. On success sets
// req.user = { uid, email, name, picture, role, signedInAt }.
const verifyToken = (req, res, next) => checkToken(req, res, next, { allowUnverified: false });

// Same, but also lets through email/password accounts that haven't verified
// yet. Only for saving the profile right after sign-up.
const verifyTokenAllowUnverified = (req, res, next) => checkToken(req, res, next, { allowUnverified: true });

// For public routes that show a little more to a logged-in visitor: without a token the
// request goes on with no req.user.
const optionalUser = (req, res, next) =>
  req.headers.authorization ? checkToken(req, res, next, { allowUnverified: true }) : next();

async function checkToken(req, res, next, { allowUnverified }) {
  const auth = getAuth();
  if (!auth) {
    console.error("Firebase Admin is not configured: set FIREBASE_SERVICE_ACCOUNT");
    return res.status(500).send({ message: "Authentication is not configured on the server" });
  }

  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  // `code` lets the client tell "not logged in" apart from "token rejected"
  if (!token) return res.status(401).send({ code: "TOKEN_MISSING", message: "Please log in to continue" });

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch (error) {
    return res
      .status(401)
      .send({ code: "TOKEN_INVALID", message: "Your session has expired, please log in again" });
  }

  try {
    if (!allowUnverified && !(await hasVerifiedEmail(auth, decoded))) {
      return res
        .status(403)
        .send({ code: "EMAIL_NOT_VERIFIED", message: "Please verify your email address to continue" });
    }

    const email = decoded.email?.toLowerCase();
    const dbUser = email ? await collections.users.findOne({ email }) : null;
    // A banned account is also disabled in Firebase; this catches a session it still had
    if (dbUser?.banned) {
      return res.status(403).send({ code: "ACCOUNT_BANNED", message: "This account has been suspended" });
    }
    req.user = {
      uid: decoded.uid,
      email,
      name: decoded.name || dbUser?.name || null,
      picture: decoded.picture || dbUser?.photoURL || null,
      role: roleOf(dbUser),
      signedInAt: new Date(decoded.auth_time * 1000), // when they last proved who they are, not when the token was refreshed
    };
    next();
  } catch (error) {
    console.error("Error checking the signed-in user:", error);
    return res.status(500).send({ message: "Couldn't check your account, please try again" });
  }
}

// Use after verifyToken, for changes that need the account owner and not just an open
// browser: they must have signed in again within the last RECENT_SIGN_IN_MINUTES.
function requireRecentSignIn(req, res, next) {
  if (Date.now() - req.user.signedInAt.getTime() > RECENT_SIGN_IN_MINUTES * 60 * 1000) {
    return res.status(403).send({ code: "RECENT_SIGN_IN_REQUIRED", message: "Please confirm it's you first" });
  }
  next();
}

// Use after verifyToken. Only admins get through.
function requireAdmin(req, res, next) {
  if (!isAdminRole(req.user?.role)) return res.status(403).send({ message: "Admins only" });
  next();
}

const isOwnerOrAdmin = (user, ownerEmail) =>
  isAdminRole(user.role) || (!!ownerEmail && String(ownerEmail).toLowerCase() === user.email);

module.exports = { verifyToken, verifyTokenAllowUnverified, optionalUser, requireRecentSignIn, requireAdmin, isOwnerOrAdmin, roleOf, isAdminRole };
