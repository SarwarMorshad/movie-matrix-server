const Stripe = require("stripe");

// Stripe client, created on first use. Without STRIPE_SECRET_KEY the payment routes
// answer 503 instead of crashing the server. Use a test-mode key (sk_test_…).
let client;
const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
};

module.exports = { getStripe };
