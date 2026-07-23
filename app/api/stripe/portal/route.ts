import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ensureBillingUser } from "@/lib/billing";
import { hasDatabaseUrl } from "@/lib/db";
import { getStripe, getStripeAppUrl } from "@/lib/stripe";

export async function POST() {
  try {
    if (!hasDatabaseUrl) {
      return NextResponse.json({ ok: false, error: "Billing is unavailable because DATABASE_URL is not configured in production." }, { status: 503 });
    }

    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: false, error: "You need to sign in before opening billing." }, { status: 401 });
    }

    const user = await ensureBillingUser(userId);
    if (!user.stripeCustomerId) {
      return NextResponse.json({ ok: false, error: "No Stripe customer is linked to this account yet." }, { status: 400 });
    }

    const stripe = getStripe();
    const portal = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${getStripeAppUrl()}/app/workspace/tools`,
    });

    return NextResponse.json({ ok: true, url: portal.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to open billing portal." }, { status: 500 });
  }
}