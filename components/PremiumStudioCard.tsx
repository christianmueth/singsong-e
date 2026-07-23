"use client";

import Link from "next/link";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import StripeCheckoutButton from "@/components/StripeCheckoutButton";
import StripePortalButton from "@/components/StripePortalButton";

type PremiumStudioCardProps = {
  isPremium: boolean;
  isSignedIn?: boolean;
};

const premiumFeatures = [
  "Unlimited AI-assisted songwriting and production-planning sessions.",
  "Priority use of demo-audio generation, multitrack stem editing, and export workflows.",
  "A dedicated premium lane for collaborator handoff and release prep workflows.",
];

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default function PremiumStudioCard({ isPremium, isSignedIn = false }: PremiumStudioCardProps) {
  const premiumEntryTarget = "/app/workspace/tools";

  return (
    <section className="rounded-3xl border border-amber-200 bg-[linear-gradient(135deg,_#fffbeb_0%,_#ffffff_45%,_#fff7ed_100%)] p-6 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-800">Premium studio</p>
      <h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-950">
        {isPremium ? "Premium is active for this studio account." : "Unlock the paid studio plan for deeper AI-assisted workflows."}
      </h2>
      <div className="mt-4 space-y-3">
        {premiumFeatures.map((feature) => (
          <div key={feature} className="rounded-2xl border border-amber-200 bg-white/80 px-4 py-3 text-sm leading-6 text-slate-700">
            {feature}
          </div>
        ))}
      </div>
      {!isPremium && !isSignedIn && hasClerkEnv ? (
        <div className="mt-5 rounded-2xl border border-amber-200 bg-white/80 px-4 py-4 text-sm leading-6 text-slate-700">
          Sign in or create an account to attach billing to your studio session, then return here to start premium checkout.
        </div>
      ) : null}
      {!isPremium && !isSignedIn && !hasClerkEnv ? (
        <div className="mt-5 rounded-2xl border border-amber-200 bg-white/80 px-4 py-4 text-sm leading-6 text-slate-700">
          Premium billing attaches to a signed-in studio account. Public studio editing is available now, but checkout stays disabled until the account session is restored.
        </div>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-3">
        {isPremium ? <StripePortalButton /> : isSignedIn ? <StripeCheckoutButton /> : hasClerkEnv ? (
          <>
            <SignUpButton mode="modal" forceRedirectUrl={premiumEntryTarget} signInForceRedirectUrl={premiumEntryTarget}>
              <button className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
                Start premium setup
              </button>
            </SignUpButton>
            <SignInButton mode="modal" forceRedirectUrl={premiumEntryTarget} signUpForceRedirectUrl={premiumEntryTarget}>
              <button className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">
                Sign in to upgrade
              </button>
            </SignInButton>
          </>
        ) : (
          <Link href="/app/workspace" className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
            Use the studio now
          </Link>
        )}
      </div>
    </section>
  );
}