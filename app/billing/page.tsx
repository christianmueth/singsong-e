import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import AiSurface from "@/components/AiSurface";
import BillingActions from "@/components/BillingActions";
import FaqSection, { type FaqItem } from "@/components/FaqSection";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import SiteFooter from "@/components/SiteFooter";
import { getOptionalClerkUserId } from "@/lib/clerk";
import { safeGetUserByClerkId } from "@/lib/db";
import { hasGrantedPremium } from "@/lib/premium";
import { getPremiumDisplayPrice, getSubscriptionPeriod, type DisplayPrice } from "@/lib/stripe";
import { STUDIO_HREF } from "@/lib/site";

/**
 * Plans & billing, laid out like Mate-E's billing page: heading, checkout banner, "Your plan" card,
 * Free and Premium side by side, a comparison table and pricing questions. Visitors who are not
 * signed in see the same plans with sign-up buttons.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Plans and Billing | SingSong-E" },
  description: "SingSong-E is free to start. Premium is a monthly subscription you can cancel any time.",
  robots: { index: false },
};

const PAGE_LAYOUT = "min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14";
const CARD = "ai-card rounded-[2rem] border border-teal-100 bg-white shadow-sm";

// What each plan includes. Premium's extras are the ones SingSong-E has always listed for it.
const FREE_HIGHLIGHTS = [
  "Song drafts: title, hook, lyrics, arrangement, key and tempo",
  "The song editor and the audio editor",
  "Demo audio from your draft",
  "2 produced songs a day (finished, mixed audio)",
  "Downloads: WAV, lyrics and project brief",
  "Cloud projects when you sign in",
];
const PREMIUM_HIGHLIGHTS = [
  "Up to 20 produced songs a day, 120 a month",
  "Unlimited AI-assisted songwriting and production-planning sessions",
  "Priority demo-audio generation",
  "Priority multitrack stem editing and export",
  "A dedicated premium lane for collaborator handoff and release prep",
];
const COMPARISON: Array<{ label: string; free: string; premium: string }> = [
  { label: "Song drafts", free: "Included", premium: "Included" },
  { label: "Song editor", free: "Included", premium: "Included" },
  { label: "Audio editor", free: "Included", premium: "Included" },
  { label: "Downloads (WAV, lyrics, brief)", free: "Included", premium: "Included" },
  { label: "Cloud projects", free: "When signed in", premium: "Included" },
  { label: "Songwriting and planning sessions", free: "Included", premium: "Unlimited" },
  { label: "Demo audio", free: "Standard", premium: "Priority" },
  { label: "Produced songs (finished audio)", free: "2 a day", premium: "20 a day, 120 a month" },
  { label: "Stem editing and export", free: "Standard", premium: "Priority" },
  { label: "Collaborator handoff and release prep", free: "\u2014", premium: "Premium lane" },
];

type BillingSearchParams = Promise<{ checkout?: string | string[] }>;

export default async function BillingPage({ searchParams }: { searchParams: BillingSearchParams }) {
  const clerkUserId = await getOptionalClerkUserId("[BillingPage]");
  if (!clerkUserId) {
    // Visitors see the plans; choosing one needs an account.
    return <PublicPlans />;
  }

  const checkoutState = pickSearchParam((await searchParams).checkout);
  const user = await safeGetUserByClerkId({
    clerkUserId,
    select: { isPremium: true, stripeCustomerId: true, stripeSubscriptionId: true, subscriptionStatus: true },
    createIfMissing: true,
    logLabel: "[BillingPage]",
  });
  const billingReady = Boolean(user);
  const paidPremium = Boolean(user?.isPremium);
  // Premium given to the account (its email is on the server's list), with no subscription to manage.
  const granted = !paidPremium && (await hasGrantedPremium());
  const isPremium = paidPremium || granted;
  const status = user?.subscriptionStatus ?? null;
  const trialing = paidPremium && status === "trialing";
  const [price, period] = await Promise.all([
    getPremiumDisplayPrice(),
    paidPremium && user?.stripeSubscriptionId ? getSubscriptionPeriod(user.stripeSubscriptionId) : Promise.resolve(null),
  ]);
  const premiumAmount = price ? formatAmount(price) : null;
  const perMonth = premiumAmount ? `${premiumAmount} a month` : "a monthly subscription";
  // A Stripe customer exists as soon as someone opens checkout, so only a status means there is something to manage.
  const hasSubscriptionHistory = Boolean(user?.stripeCustomerId && status);
  const banner = buildBanner(checkoutState, isPremium);

  return (
    <AiSurface>
      <main className={PAGE_LAYOUT}>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
          <PageHeading
            eyebrow="Plans & billing"
            title={isPremium ? "You're on SingSong-E Premium" : "Upgrade your AI music studio"}
            subtitle={granted ? "Premium is on for your account, free of charge. Every Premium feature is unlocked." : trialing ? "Your free trial is on. Every Premium feature is unlocked." : isPremium ? "Thanks for supporting SingSong-E. Manage your subscription below." : `Free to start. Premium is ${perMonth}, and you can cancel any time.`}
          />

          {banner ? (
            <p role="status" className={`mx-auto w-full max-w-3xl rounded-2xl px-5 py-4 text-center text-sm ${banner.tone === "success" ? "border border-teal-200 bg-teal-50 text-teal-900" : "border border-amber-200 bg-amber-50 text-amber-900"}`}>
              {banner.message}
            </p>
          ) : null}

          <section aria-labelledby="your-plan" className={`${CARD} mx-auto w-full max-w-3xl p-6 sm:p-8`}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Your plan</p>
                <h2 id="your-plan" className="mt-1 text-2xl font-semibold tracking-tight text-teal-950">{isPremium ? "Premium" : "Free"}</h2>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${isPremium ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-700"}`}>
                {granted ? "Complimentary" : statusLabel(status, isPremium, billingReady, Boolean(period?.cancelAtPeriodEnd))}
              </span>
            </div>

            <dl className="mt-6 grid gap-5 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-slate-500">{granted ? "Billing" : trialing ? "Trial ends on" : isPremium ? (period?.cancelAtPeriodEnd ? "Ends on" : "Renews on") : "Billing"}</dt>
                <dd className="mt-1 font-medium text-slate-950">{granted ? "No subscription needed" : isPremium ? formatDate(period?.periodEnd ?? null) : "No subscription"}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Price</dt>
                <dd className="mt-1 font-medium text-slate-950">{granted ? "$0" : isPremium ? (premiumAmount ? `${premiumAmount} a month` : "Monthly") : "$0"}</dd>
              </div>
            </dl>

            {!billingReady ? (
              <p className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Billing is temporarily unavailable. Upgrading and managing your subscription will be back shortly.
              </p>
            ) : null}

            <div className="mt-6 flex flex-col gap-4 border-t border-teal-50 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-600">
                {granted
                  ? "There's nothing to pay or manage: Premium stays on for this account."
                  : isPremium
                  ? "Update your card, download invoices or cancel in the secure Stripe portal."
                  : hasSubscriptionHistory
                    ? `Your Premium subscription has ended. Upgrade again for ${perMonth}.`
                    : `You're on the free plan. Unlock Premium for ${perMonth}.`}
              </p>
              {billingReady && (!granted || hasSubscriptionHistory) ? (
                <div className="shrink-0">
                  <BillingActions isPremium={isPremium} hasCustomer={hasSubscriptionHistory} portalLabel={paidPremium ? "Manage subscription" : "Past invoices"} />
                </div>
              ) : null}
            </div>
          </section>

          <PlanCards
            premiumAmount={premiumAmount}
            currentPremium={isPremium}
            premiumAction={
              isPremium ? (
                <p className="rounded-full bg-teal-50 px-5 py-3 text-center text-sm font-medium text-teal-900">Your current plan</p>
              ) : billingReady ? (
                <BillingActions isPremium={false} hasCustomer={false} fullWidth />
              ) : null
            }
            freeAction={
              <p className="rounded-full border border-slate-200 bg-white px-5 py-3 text-center text-sm font-medium text-slate-600">
                {isPremium ? "Included in Premium" : "Your current plan"}
              </p>
            }
          />

          <PlanComparison premiumAmount={premiumAmount} />

          <FaqSection id="billing-faq" title="Pricing questions" items={billingFaq(perMonth)} className="max-w-4xl" />

          <div className="flex flex-col items-center gap-6 pb-2 text-center">
            <p className="text-sm text-slate-600">
              Questions about a charge?{" "}
              <Link href="/support" className="font-medium text-teal-700 underline underline-offset-4 hover:text-teal-900">Contact support</Link>.
            </p>
            <SiteFooter />
          </div>
        </div>
      </main>
    </AiSurface>
  );
}

async function PublicPlans() {
  const price = await getPremiumDisplayPrice();
  const premiumAmount = price ? formatAmount(price) : null;
  const perMonth = premiumAmount ? `${premiumAmount} a month` : "a monthly subscription";
  const hasClerk = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  const startButton = (label: string, primary: boolean) =>
    hasClerk ? (
      <HomeClerkAuthControls nextTarget="/billing" startLabel={label} />
    ) : (
      <Link
        href={STUDIO_HREF}
        className={primary ? "rounded-full bg-teal-600 px-6 py-3 text-center text-sm font-medium text-white hover:bg-teal-700" : "rounded-full border border-teal-200 bg-white px-6 py-3 text-center text-sm font-medium text-teal-900 hover:bg-teal-50"}
      >
        {label}
      </Link>
    );

  return (
    <AiSurface>
      <main className={PAGE_LAYOUT}>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
          <PageHeading
            eyebrow="Pricing"
            title="Simple pricing for your AI music studio"
            subtitle={`Start free, no card needed. Upgrade to Premium for ${perMonth} when you want more, and cancel any time.`}
          />

          <PlanCards
            premiumAmount={premiumAmount}
            currentPremium={false}
            freeAction={<div className="flex flex-wrap justify-center gap-3">{startButton("Start free", false)}</div>}
            premiumAction={
              <div className="flex flex-col items-center gap-2">
                <div className="flex flex-wrap justify-center gap-3">{startButton("Get started", true)}</div>
                <p className="text-xs text-slate-500">Create a free account, then upgrade from this page.</p>
              </div>
            }
          />

          <PlanComparison premiumAmount={premiumAmount} />

          <FaqSection id="billing-faq" title="Pricing questions" items={billingFaq(perMonth)} className="max-w-4xl" />

          <div className="flex flex-col items-center gap-6 pb-2 text-center">
            <Link href="/about" className="text-sm font-medium text-teal-700 underline underline-offset-4 hover:text-teal-900">
              Learn more about SingSong-E
            </Link>
            <SiteFooter />
          </div>
        </div>
      </main>
    </AiSurface>
  );
}

function PageHeading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return (
    <header className="mx-auto max-w-3xl text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">{eyebrow}</p>
      <h1 className="ai-title mt-2 pb-1 text-3xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-slate-700 sm:text-lg">{subtitle}</p>
    </header>
  );
}

/** Free and Premium side by side. */
function PlanCards({ premiumAmount, currentPremium, freeAction, premiumAction }: {
  premiumAmount: string | null;
  currentPremium: boolean;
  freeAction: ReactNode;
  premiumAction: ReactNode;
}) {
  return (
    <section aria-label="Plans" className="mx-auto grid w-full max-w-4xl gap-5 md:grid-cols-2">
      <article className={`${CARD} flex flex-col p-7 sm:p-8`}>
        <h2 className="text-lg font-semibold text-slate-950">Free</h2>
        <p className="mt-1 text-sm text-slate-600">The whole studio, to write, edit and export.</p>
        <p className="mt-5 flex items-baseline gap-1.5">
          <span className="text-4xl font-semibold tracking-tight text-teal-950">$0</span>
          <span className="text-sm text-slate-500">forever</span>
        </p>
        <FeatureList items={FREE_HIGHLIGHTS} />
        <div className="mt-auto pt-7">{freeAction}</div>
      </article>

      <article className="ai-card ai-ring relative flex flex-col rounded-[2rem] border-2 border-teal-500 bg-white p-7 shadow-[0_24px_80px_rgba(7,107,31,0.14)] sm:p-8">
        <span className="absolute -top-3 left-7 rounded-full bg-teal-600 px-3 py-1 text-xs font-semibold text-white">
          {currentPremium ? "Your plan" : "Full studio"}
        </span>
        <h2 className="text-lg font-semibold text-slate-950">Premium</h2>
        <p className="mt-1 text-sm text-slate-600">Everything in Free, plus:</p>
        <p className="mt-5 flex items-baseline gap-1.5">
          <span className="text-4xl font-semibold tracking-tight text-teal-950">{premiumAmount ?? "Monthly"}</span>
          <span className="text-sm text-slate-500">{premiumAmount ? "per month" : "price shown at checkout"}</span>
        </p>
        <FeatureList items={PREMIUM_HIGHLIGHTS} accent />
        <div className="mt-auto pt-7">{premiumAction}</div>
      </article>
    </section>
  );
}

function FeatureList({ items, accent = false }: { items: string[]; accent?: boolean }) {
  return (
    <ul className="mt-6 space-y-2.5 text-sm text-slate-700">
      {items.map((item) => (
        <li key={item} className="flex gap-2.5">
          <svg viewBox="0 0 20 20" className={`mt-0.5 h-4 w-4 shrink-0 ${accent ? "text-teal-600" : "text-slate-400"}`} fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.8 6.8-6.8a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
          </svg>
          {item}
        </li>
      ))}
    </ul>
  );
}

function PlanComparison({ premiumAmount }: { premiumAmount: string | null }) {
  return (
    <section aria-labelledby="compare-heading" className={`${CARD} mx-auto w-full max-w-4xl p-6 sm:p-8`}>
      <h2 id="compare-heading" className="text-center text-xl font-semibold tracking-tight text-teal-950 sm:text-2xl">Compare plans</h2>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-teal-100">
              <th scope="col" className="py-3 pr-4 font-medium"><span className="sr-only">Feature</span></th>
              <th scope="col" className="py-3 pr-4 font-semibold text-slate-950">Free</th>
              <th scope="col" className="py-3 font-semibold text-teal-800">
                Premium
                {premiumAmount ? <span className="block text-xs font-medium sm:inline sm:text-sm"><span className="hidden sm:inline"> · </span>{premiumAmount}/month</span> : null}
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map((row) => (
              <tr key={row.label} className="border-b border-slate-100 last:border-0">
                <th scope="row" className="py-3 pr-4 font-medium text-slate-700">{row.label}</th>
                <td className="py-3 pr-4 text-slate-600">{row.free}</td>
                <td className="py-3 font-medium text-slate-950">{row.premium}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function billingFaq(perMonth: string): FaqItem[] {
  return [
    {
      question: "Do I need a credit card to start?",
      answer: "No. The Free plan costs nothing and needs no card. It includes song drafts, the song and audio editors, demo audio and downloads, and it does not expire.",
    },
    {
      question: "What do I get with Premium?",
      answer: `Premium is ${perMonth}. It adds unlimited AI-assisted songwriting and production-planning sessions, priority demo-audio generation, stem editing and export, and a dedicated lane for collaborator handoff and release prep.`,
    },
    {
      question: "Can I cancel any time?",
      answer: "Yes. On this page, choose Manage subscription to open the secure Stripe billing portal, where you can cancel, update your card or download invoices.",
    },
    {
      question: "How are payments handled?",
      answer: "Payments are processed by Stripe. SingSong-E receives only your subscription status and billing identifiers, never your full card number.",
    },
  ];
}

function pickSearchParam(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] || "";
  return value || "";
}

function buildBanner(checkoutState: string, isPremium: boolean) {
  if (checkoutState === "success" && isPremium) return { tone: "success" as const, message: "Welcome to Premium. Everything is unlocked." };
  if (checkoutState === "success") return { tone: "warning" as const, message: "Payment received. Your Premium access will switch on in a moment; refresh this page shortly." };
  if (checkoutState === "cancelled" || checkoutState === "canceled") return { tone: "warning" as const, message: "Checkout was canceled. You haven't been charged." };
  return null;
}

function statusLabel(status: string | null, isPremium: boolean, billingReady: boolean, endsSoon: boolean) {
  if (!billingReady) return "Unavailable";
  if (status === "trialing") return "Trial";
  if (status === "past_due" || status === "unpaid") return "Payment due";
  if (endsSoon || (status === "canceled" && isPremium)) return "Ends soon";
  if (status === "canceled") return "Canceled";
  return isPremium ? "Active" : "Free plan";
}

function formatDate(value: Date | null) {
  if (!value) return "\u2014";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(value);
}

function formatAmount(price: DisplayPrice) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: price.currency.toUpperCase(),
    minimumFractionDigits: price.amount % 100 ? 2 : 0,
  }).format(price.amount / 100);
}
