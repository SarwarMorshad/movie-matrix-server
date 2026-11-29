const crypto = require("crypto");

// 4-digit profile PINs, stored as a salted scrypt hash ("salt:hash", hex).

const isPin = (value) => typeof value === "string" && /^\d{4}$/.test(value);

const hashPin = (pin) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${hash}`;
};

const pinMatches = (pin, stored) => {
  if (!isPin(pin) || typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const candidate = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
};

module.exports = { isPin, hashPin, pinMatches };
