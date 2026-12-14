const { collections } = require("../config/db");
const { PAID_PLANS, limitsFor } = require("../config/plans");

const { users, settings } = collections;

// Keeps users.plan / users.billing in step with Stripe. Used by the success page,
// the "Manage billing" return trip and the webhook, so they all agree.
//
// users.uid (Firebase uid, saved at checkout) and
// users.billing = { interval, customerId, subscriptionId, status, periodEnd, cancelAt, since }

// Stripe moved current_period_end onto subscription items in newer API versions
const periodEndOf = (sub) => {
  const seconds = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return seconds ? new Date(seconds * 1000) : null;
};

// Statuses in which the member keeps the paid plan
const KEEPS_PLAN = ["active", "trialing", "past_due"];

// A paid checkout finished: move the account to its plan, ending any older subscription
async function activateFromSession(stripe, session) {
  const { plan, interval, uid } = session.metadata || {};
  if (!PAID_PLANS[plan] || !uid) return null;
  const email = session.customer_details?.email || session.customer_email;
  const account = (await users.findOne({ uid })) || (email ? await users.findOne({ email }) : null);
  if (!account) return null;

  const old = account.billing?.subscriptionId;
  if (old && old !== session.subscription) {
    try {
      await stripe.subscriptions.cancel(old);
    } catch (error) {
      if (error?.code !== "resource_missing") console.error("Couldn't cancel the old subscription:", error.message);
    }
  }

  let sub = null;
  try {
    sub = await stripe.subscriptions.retrieve(session.subscription);
  } catch {
    // the plan still changes; dates fill in on the next sync
  }

  await users.updateOne(
    { _id: account._id },
    {
      $set: {
        plan,
        uid,
        billing: {
          interval,
          customerId: session.customer,
          subscriptionId: session.subscription,
          checkoutSessionId: session.id,
          status: sub?.status || "active",
          periodEnd: sub ? periodEndOf(sub) : null,
          cancelAt: null,
          since: account.billing?.subscriptionId === session.subscription ? account.billing.since : new Date(),
        },
      },
    }
  );
  return { plan, interval };
}

// A subscription changed in Stripe (portal, renewal, failed payment, cancelled).
// Only the account's current subscription counts: an old one we ended on an
// upgrade must not move the member back to Free.
async function applySubscription(sub) {
  const account = await users.findOne({ "billing.subscriptionId": sub.id });
  if (!account) return null;

  const keeps = KEEPS_PLAN.includes(sub.status);
  const cancelAt = sub.cancel_at ? new Date(sub.cancel_at * 1000) : sub.cancel_at_period_end ? periodEndOf(sub) : null;
  const plan = keeps ? sub.metadata?.plan || account.plan : "free";

  await users.updateOne(
    { _id: account._id },
    {
      $set: {
        plan,
        "billing.status": sub.status,
        "billing.periodEnd": periodEndOf(sub),
        "billing.cancelAt": keeps ? cancelAt : null,
        ...(keeps ? {} : { "billing.endedAt": new Date() }),
      },
    }
  );
  return { plan, status: sub.status };
}

// What the client sees about billing (no Stripe ids)
const billingSummary = (account) => {
  const b = account?.billing;
  const plan = account?.plan || "free";
  return {
    plan,
    limits: limitsFor(plan),
    billing: b
      ? {
          interval: b.interval || null,
          status: b.status || null,
          renewsAt: !b.cancelAt && plan !== "free" ? b.periodEnd || null : null,
          endsAt: b.cancelAt || null,
          canManage: Boolean(b.customerId),
        }
      : null,
  };
};

// "test" or "live", from the secret key — a portal set up in one mode doesn't exist in the other
const keyMode = () => (String(process.env.STRIPE_SECRET_KEY || "").startsWith("sk_live_") ? "live" : "test");

// The Customer Portal setup this app uses (cancel at period end, card, invoices;
// plan changes stay on our Plans page). Made once through the API and remembered.
async function portalConfiguration(stripe) {
  const saved = await settings.findOne({ _id: "stripePortal" });
  if (saved?.mode === keyMode() && saved?.configurationId) return saved.configurationId;

  const config = await stripe.billingPortal.configurations.create({
    business_profile: { headline: "Movie Matrix — manage your plan" },
    features: {
      subscription_cancel: { enabled: true, mode: "at_period_end", cancellation_reason: { enabled: true, options: ["too_expensive", "unused", "other"] } },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: { enabled: false },
    },
    metadata: { app: "movie-matrix" },
  });
  await settings.updateOne(
    { _id: "stripePortal" },
    { $set: { configurationId: config.id, mode: keyMode(), createdAt: new Date() } },
    { upsert: true }
  );
  return config.id;
}

module.exports = { activateFromSession, applySubscription, billingSummary, portalConfiguration, periodEndOf };
