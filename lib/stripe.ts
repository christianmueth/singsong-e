import Stripe from "stripe";

let stripeClient: Stripe | null = null;

export function getStripe() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is not configured.");
  }

  if (!stripeClient) {
    stripeClient = new Stripe(secretKey, {
      apiVersion: "2025-06-30.basil",
      typescript: true,
    });
  }

  return stripeClient;
}

export function getStripeAppUrl() {
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

export function getStripePremiumPriceId() {
  const priceId = process.env.STRIPE_PREMIUM_PRICE_ID;
  if (!priceId) {
    throw new Error("STRIPE_PREMIUM_PRICE_ID is not configured.");
  }
  return priceId;
}

export function getStripeWebhookSecret() {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    throw new Error("STRIPE_WEBHOOK_SECRET is not configured.");
  }
  return webhookSecret;
}
export type DisplayPrice = { amount: number; currency: string; interval: string };

let cachedPrice: { value: DisplayPrice | null; at: number } | null = null;

/** The Premium price as Stripe has it, for showing on the Billing page. Null when Stripe isn't set up. */
export async function getPremiumDisplayPrice(): Promise<DisplayPrice | null> {
  if (cachedPrice && Date.now() - cachedPrice.at < 10 * 60 * 1000) return cachedPrice.value;
  let value: DisplayPrice | null = null;
  try {
    const price = await getStripe().prices.retrieve(getStripePremiumPriceId());
    if (typeof price.unit_amount === "number") {
      value = { amount: price.unit_amount, currency: price.currency, interval: price.recurring?.interval || "month" };
    }
  } catch (error) {
    console.error("[stripe] Could not load the Premium price:", error instanceof Error ? error.message : error);
  }
  cachedPrice = { value, at: Date.now() };
  return value;
}

/** When the current period ends, and whether the subscription stops then. Null when unknown. */
export async function getSubscriptionPeriod(subscriptionId: string): Promise<{ periodEnd: Date | null; cancelAtPeriodEnd: boolean } | null> {
  try {
    const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
    const end = subscription.items.data[0]?.current_period_end;
    return { periodEnd: end ? new Date(end * 1000) : null, cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end) };
  } catch (error) {
    console.error("[stripe] Could not load the subscription:", error instanceof Error ? error.message : error);
    return null;
  }
}