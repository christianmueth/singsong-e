"use client";

import Link from "next/link";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import StripeCheckoutButton from "@/components/StripeCheckoutButton";
import StripePortalButton from "@/components/StripePortalButton";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
const BILLING_HREF = "/billing";

/** The buttons on the Billing page: manage, upgrade, or sign in first. */
export default function BillingActions({ isPremium, isSignedIn }: { isPremium: boolean; isSignedIn: boolean }) {
  if (isPremium) return <StripePortalButton />;
  if (isSignedIn) return <StripeCheckoutButton />;
  if (!hasClerkEnv) {
    return (
      <Link href="/app/workspace" className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
        Use the studio now
      </Link>
    );
  }
  return (
    <>
      <SignUpButton mode="modal" forceRedirectUrl={BILLING_HREF} signInForceRedirectUrl={BILLING_HREF}>
        <button className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">Create an account</button>
      </SignUpButton>
      <SignInButton mode="modal" forceRedirectUrl={BILLING_HREF} signUpForceRedirectUrl={BILLING_HREF}>
        <button className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">Sign in</button>
      </SignInButton>
    </>
  );
}
