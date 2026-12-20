// Email/password accounts created on or after this moment must verify their
// email before they can use the API. Older accounts are grandfathered.
// Keep in sync with the client's src/config/auth.js.
const VERIFICATION_REQUIRED_SINCE = new Date("2026-11-21T00:00:00Z");

// How recently someone must have signed in (or confirmed their password / Google account)
// for owner-only changes such as resetting a forgotten profile PIN.
const RECENT_SIGN_IN_MINUTES = 5;

module.exports = { VERIFICATION_REQUIRED_SINCE, RECENT_SIGN_IN_MINUTES };
