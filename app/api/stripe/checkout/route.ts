import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ensureBillingUser, syncStripeCustomer } from "@/lib/billing";
import { hasDatabaseUrl } from "@/lib/db";
import { getStripe, getStripeAppUrl, getStripePremiumPriceId } from "@/lib/stripe";

export async function POST() {
  try {
    if (!hasDatabaseUrl) {
      return NextResponse.json({ ok: false, error: "Billing is unavailable because DATABASE_URL is not configured in production." }, { status: 503 });
    }

    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: false, error: "You need to sign in before starting checkout." }, { status: 401 });
    }

    const stripe = getStripe();
    const appUrl = getStripeAppUrl();
    const premiumPriceId = getStripePremiumPriceId();
    const user = await ensureBillingUser(userId);

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        metadata: { clerkUserId: userId },
      });
      customerId = customer.id;
      await syncStripeCustomer(userId, customerId);
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      success_url: `${appUrl}/app/workspace/tools?checkout=success`,
      cancel_url: `${appUrl}/app/workspace/tools?checkout=cancelled`,
      line_items: [{ price: premiumPriceId, quantity: 1 }],
      allow_promotion_codes: true,
      metadata: { clerkUserId: userId, priceId: premiumPriceId },
      subscription_data: {
        metadata: { clerkUserId: userId },
      },
    });

    return NextResponse.json({ ok: true, url: session.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to start Stripe checkout." }, { status: 500 });
  }
}