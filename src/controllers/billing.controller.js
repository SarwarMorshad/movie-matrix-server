const { collections } = require("../config/db");
const { handle } = require("../utils/http");
const { getStripe } = require("../services/stripe");
const { PAID_PLANS, INTERVALS, CLIENT_URLS } = require("../config/plans");

const { users } = collections;

// Subscriptions through Stripe Checkout (test mode).
//   POST /billing/checkout { plan, interval }  -> { url } of a Stripe-hosted payment page
//   GET  /billing/checkout/:sessionId          -> after paying: checks the session with Stripe
//                                                  and moves the account to the plan
// Renewals, cancelling and plan limits come with the webhook (Phase 19).

const notConfigured = (res) =>
  res.status(503).send({ code: "PAYMENTS_OFF", message: "Payments aren't set up on the server yet" });

// The client address to come back to: the caller's own origin if it's one of ours
const returnBase = (req) => {
  const origin = (req.get("origin") || "").replace(/\/$/, "");
  return CLIENT_URLS.includes(origin) ? origin : CLIENT_URLS[CLIENT_URLS.length - 1];
};

const createCheckout = handle("Error starting checkout", async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return notConfigured(res);

  const { plan, interval } = req.body || {};
  const chosen = PAID_PLANS[plan];
  if (!chosen || !INTERVALS[interval]) return res.status(400).send({ message: "Pick a paid plan and monthly or yearly billing" });

  const account = await users.findOne({ email: req.user.email });
  if ((account?.plan || "free") === plan) return res.status(409).send({ message: `You're already on ${chosen.name}` });

  const base = returnBase(req);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    client_reference_id: req.user.uid,
    ...(account?.billing?.customerId ? { customer: account.billing.customerId } : { customer_email: req.user.email }),
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: chosen.price[interval],
          recurring: { interval: INTERVALS[interval] },
          product_data: { name: `Movie Matrix ${chosen.name}` },
        },
      },
    ],
    metadata: { uid: req.user.uid, plan, interval },
    subscription_data: { metadata: { uid: req.user.uid, plan, interval } },
    success_url: `${base}/plans/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/plans?checkout=cancelled`,
  });

  res.send({ url: session.url });
});

const confirmCheckout = handle("Error confirming checkout", async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return notConfigured(res);

  const id = String(req.params.sessionId || "");
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return res.status(400).send({ message: "Invalid checkout session" });

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(id);
  } catch {
    return res.status(404).send({ message: "Checkout session not found" });
  }
  // Only the account that started this checkout can use it
  if (session.client_reference_id !== req.user.uid) return res.status(403).send({ message: "This checkout belongs to another account" });

  const paid = session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status);
  if (!paid) return res.status(402).send({ code: "NOT_PAID", message: "This checkout wasn't completed" });

  const { plan, interval } = session.metadata || {};
  if (!PAID_PLANS[plan]) return res.status(400).send({ message: "Unknown plan on this checkout" });

  // Moving between paid plans (e.g. Pro -> Premium): end the old subscription, so the
  // member isn't billed for both. Same session twice (a page refresh) changes nothing.
  const account = await users.findOne({ email: req.user.email });
  const oldSubscription = account?.billing?.subscriptionId;
  if (oldSubscription && oldSubscription !== session.subscription) {
    try {
      await stripe.subscriptions.cancel(oldSubscription);
    } catch (error) {
      if (error?.code !== "resource_missing") console.error("Couldn't cancel the old subscription:", error.message);
    }
  }

  await users.updateOne(
    { email: req.user.email },
    {
      $set: {
        plan,
        billing: {
          interval,
          customerId: session.customer,
          subscriptionId: session.subscription,
          checkoutSessionId: session.id,
          since: new Date(),
        },
      },
    },
    { upsert: true }
  );
  res.send({ plan, interval });
});

module.exports = { createCheckout, confirmCheckout };
