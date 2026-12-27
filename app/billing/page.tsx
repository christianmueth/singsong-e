import type { Metadata } from "next";
import Link from "next/link";
import AiSurface from "@/components/AiSurface";
import BillingActions from "@/components/BillingActions";
import SiteFooter from "@/components/SiteFooter";
import { getOptionalClerkUserId } from "@/lib/clerk";
import { safeGetUserByClerkId } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Billing",
  description: "See your SingSong-E plan, upgrade to Premium, or manage and cancel your subscription.",
  robots: { index: false },
};

const PREMIUM_ADDS = [
  "Unlimited AI-assisted songwriting and production-planning sessions",
  "Priority use of demo-audio generation, multitrack stem editing and export workflows",
  "A dedicated premium lane for collaborator handoff and release prep",
];

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const { checkout } = await searchParams;
  const userId = await getOptionalClerkUserId("[BillingPage]");
  const user = userId
    ? await safeGetUserByClerkId({ clerkUserId: userId, select: { isPremium: true }, createIfMissing: true, logLabel: "[BillingPage]" })
    : null;
  const isPremium = Boolean(user?.isPremium);
  const isSignedIn = Boolean(userId);

  return (
    <AiSurface>
      <main className="min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
          <header>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Billing</p>
            <h1 className="ai-title mt-2 text-4xl font-semibold tracking-tight">Your plan</h1>
            <p className="mt-2 max-w-2xl text-base leading-7 text-slate-600">
              {isSignedIn ? "Upgrade, change your payment details or cancel, all through Stripe." : "Sign in to see your plan and manage your subscription."}
            </p>
          </header>

          {checkout === "success" ? (
            <p role="status" className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">Thanks! Your payment went through. Premium can take a moment to show here; refresh if it still says Free.</p>
          ) : checkout === "cancelled" ? (
            <p role="status" className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">Checkout was cancelled. You have not been charged.</p>
          ) : null}

          <div className="grid gap-5 md:grid-cols-[1.1fr_0.9fr]">
            <section aria-labelledby="current-plan" className="ai-card flex flex-col rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Current plan</p>
              <div className="mt-2 flex items-center gap-3">
                <h2 id="current-plan" className="text-3xl font-semibold text-slate-950">{isSignedIn ? (isPremium ? "Premium" : "Free") : "Not signed in"}</h2>
                {isPremium ? <span className="rounded-full bg-teal-600 px-2.5 py-0.5 text-xs font-semibold text-white">Active</span> : null}
              </div>
              <p className="mt-2 flex-1 text-sm leading-6 text-slate-600">
                {isPremium
                  ? "Open the Stripe billing portal to update your card, see invoices or cancel."
                  : isSignedIn
                    ? "You are on the free plan. Upgrade any time; the monthly price is shown at checkout before you pay."
                    : "Your plan is tied to your SingSong-E account."}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <BillingActions isPremium={isPremium} isSignedIn={isSignedIn} />
              </div>
            </section>

            <section aria-labelledby="premium-adds" className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
              <h2 id="premium-adds" className="text-lg font-semibold text-slate-950">What Premium adds</h2>
              <ul className="mt-3 space-y-2.5 text-sm leading-6 text-slate-700">
                {PREMIUM_ADDS.map((item) => (
                  <li key={item} className="flex gap-2">
                    <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-1 h-4 w-4 shrink-0 text-teal-600" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 10.5 3.5 3.5 7.5-8" /></svg>
                    {item}
                  </li>
                ))}
              </ul>
              <Link href="/pricing" className="mt-4 inline-block text-sm font-medium text-teal-800 underline decoration-teal-300 underline-offset-4 hover:decoration-teal-700">Compare plans</Link>
            </section>
          </div>

          <p className="text-sm leading-6 text-slate-600">
            Payments are handled securely by Stripe; SingSong-E never sees your card number. Questions about a charge? <Link href="/support" className="font-medium text-teal-800 underline decoration-teal-300 underline-offset-4">Contact support</Link>.
          </p>

          <SiteFooter />
        </div>
      </main>
    </AiSurface>
  );
}
