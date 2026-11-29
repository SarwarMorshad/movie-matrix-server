// Viewer profiles ("Who's watching?") on one account.
// AVATARS must match the avatar ids in the client's src/config/avatars.js.

const MAX_PROFILES = 5;
const MAX_PROFILE_NAME = 20;
const AVATARS = Array.from({ length: 12 }, (_, i) => `avatar-${i + 1}`);

// Wrong PINs before the profile is locked for a while
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MINUTES = 5;

module.exports = { MAX_PROFILES, MAX_PROFILE_NAME, AVATARS, MAX_PIN_ATTEMPTS, PIN_LOCK_MINUTES };
