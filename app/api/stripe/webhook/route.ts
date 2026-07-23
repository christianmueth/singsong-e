import { headers } from "next/headers";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { applyStripeSubscriptionUpdate } from "@/lib/billing";
import { getStripe, getStripeWebhookSecret } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const stripe = getStripe();
  const signature = (await headers()).get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ ok: false, error: "Missing Stripe signature." }, { status: 400 });
  }

  try {
    const payload = await request.text();
    const event = stripe.webhooks.constructEvent(payload, signature, getStripeWebhookSecret());

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id || null;
        const priceId = session.metadata?.priceId || null;
        if (typeof session.customer === "string") {
          await applyStripeSubscriptionUpdate({
            customerId: session.customer,
            subscriptionId,
            status: subscriptionId ? "active" : null,
            priceId,
          });
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        if (typeof subscription.customer === "string") {
          await applyStripeSubscriptionUpdate({
            customerId: subscription.customer,
            subscriptionId: subscription.id,
            status: subscription.status,
            priceId: subscription.items.data[0]?.price?.id || null,
          });
        }
        break;
      }
      default:
        break;
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Stripe webhook failed." }, { status: 400 });
  }
}