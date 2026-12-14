const { collections } = require("../config/db");
const { handle } = require("../utils/http");
const { getStripe } = require("../services/stripe");
const { activateFromSession, applySubscription, billingSummary, portalConfiguration } = require("../services/billing");
const { PAID_PLANS, INTERVALS, CLIENT_URLS } = require("../config/plans");

const { users } = collections;

// Subscriptions through Stripe (test mode):
//   POST /billing/checkout { plan, interval }  -> { url } of a Stripe-hosted payment page
//   GET  /billing/checkout/:sessionId          -> after paying: checks the session with Stripe, moves the plan
//   POST /billing/portal                       -> { url } of Stripe's Customer Portal (cancel, card, invoices)
//   POST /billing/sync                         -> re-reads the subscription from Stripe (after the portal)
//   POST /webhooks/stripe                      -> Stripe's own notifications (signed), see app.js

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
  // Remember the Firebase uid, so Stripe's notifications can find this account
  await users.updateOne({ email: req.user.email }, { $set: { uid: req.user.uid } }, { upsert: true });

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

  const result = await activateFromSession(stripe, session);
  if (!result) return res.status(400).send({ message: "Unknown plan on this checkout" });
  res.send(result);
});

// "Manage billing": a one-time link to Stripe's Customer Portal for this member
const openPortal = handle("Error opening billing", async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return notConfigured(res);

  const account = await users.findOne({ email: req.user.email });
  const customer = account?.billing?.customerId;
  if (!customer) return res.status(400).send({ code: "NO_BILLING", message: "There's no paid plan to manage yet" });

  const session = await stripe.billingPortal.sessions.create({
    customer,
    configuration: await portalConfiguration(stripe),
    return_url: `${returnBase(req)}/profile?billing=updated`,
  });
  res.send({ url: session.url });
});

// Back from the portal: read the current subscription from Stripe now, so the
// page is right even before (or without) the webhook
const syncBilling = handle("Error updating billing", async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return notConfigured(res);

  const account = await users.findOne({ email: req.user.email });
  const subscriptionId = account?.billing?.subscriptionId;
  if (subscriptionId) {
    try {
      await applySubscription(await stripe.subscriptions.retrieve(subscriptionId));
    } catch (error) {
      if (error?.code !== "resource_missing") throw error;
    }
  }
  res.send(billingSummary(await users.findOne({ email: req.user.email })));
});

// Stripe's notifications. The body must be the raw bytes Stripe signed (app.js
// mounts this before the JSON parser), checked with STRIPE_WEBHOOK_SECRET.
const webhook = async (req, res) => {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return notConfigured(res);

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.get("stripe-signature"), secret);
  } catch (error) {
    return res.status(400).send({ message: `Webhook signature check failed: ${error.message}` });
  }

  try {
    const obj = event.data.object;
    switch (event.type) {
      case "checkout.session.completed":
        if (obj.mode === "subscription" && ["paid", "no_payment_required"].includes(obj.payment_status)) {
          await activateFromSession(stripe, obj);
        }
        break;
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await applySubscription(obj);
        break;
      default:
        break; // other events aren't used
    }
    res.send({ received: true });
  } catch (error) {
    console.error(`Error handling Stripe event ${event.type}:`, error);
    res.status(500).send({ message: "Error handling the event" }); // Stripe retries later
  }
};

module.exports = { createCheckout, confirmCheckout, openPortal, syncBilling, webhook };
