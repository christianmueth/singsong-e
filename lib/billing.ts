import type Stripe from "stripe";
import { prisma, safeUpsertUser } from "@/lib/db";

export async function ensureBillingUser(clerkUserId: string) {
  const user = await safeUpsertUser(clerkUserId, {
    id: true,
    clerkUserId: true,
    stripeCustomerId: true,
    stripeSubscriptionId: true,
    stripePriceId: true,
    subscriptionStatus: true,
    isPremium: true,
  });

  if (!user) {
    throw new Error("User persistence is unavailable.");
  }

  return user;
}

export async function syncStripeCustomer(clerkUserId: string, customerId: string) {
  return prisma.user.update({
    where: { clerkUserId },
    data: { stripeCustomerId: customerId },
  });
}

export async function applyStripeSubscriptionUpdate(params: {
  customerId: string;
  subscriptionId: string | null;
  status: string | null;
  priceId: string | null;
}) {
  const { customerId, subscriptionId, status, priceId } = params;
  const isPremium = Boolean(status && ["trialing", "active"].includes(status));

  return prisma.user.updateMany({
    where: { stripeCustomerId: customerId },
    data: {
      stripeSubscriptionId: subscriptionId,
      subscriptionStatus: status,
      stripePriceId: priceId,
      isPremium,
    },
  });
}

export function extractSubscriptionPriceId(subscription: Stripe.Subscription) {
  return subscription.items.data[0]?.price?.id || null;
}