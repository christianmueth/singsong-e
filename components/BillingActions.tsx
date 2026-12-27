"use client";

import StripeCheckoutButton from "@/components/StripeCheckoutButton";
import StripePortalButton from "@/components/StripePortalButton";

/**
 * The Billing page's buttons, laid out like Mate-E's: upgrade through Stripe Checkout, and open the
 * Stripe billing portal when there is a subscription to manage.
 */
export default function BillingActions({
  isPremium,
  hasCustomer,
  portalLabel = "Manage subscription",
  showUpgrade = true,
  fullWidth = false,
}: {
  isPremium: boolean;
  hasCustomer: boolean;
  portalLabel?: string;
  showUpgrade?: boolean;
  fullWidth?: boolean;
}) {
  const upgrade = showUpgrade && !isPremium ? <StripeCheckoutButton fullWidth={fullWidth}>Upgrade to Premium</StripeCheckoutButton> : null;
  const portal = isPremium || hasCustomer ? <StripePortalButton label={portalLabel} fullWidth={fullWidth} /> : null;

  if (!upgrade && !portal) return null;
  return <div className={`flex flex-wrap gap-3 ${fullWidth ? "flex-col" : ""}`}>{upgrade}{portal}</div>;
}
