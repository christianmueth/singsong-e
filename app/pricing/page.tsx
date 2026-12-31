import type { Metadata } from "next";
import AiSurface from "@/components/AiSurface";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import SiteFooter from "@/components/SiteFooter";
import { STUDIO_HREF } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "Pricing | SingSong-E" },
  description: "SingSong-E is free to start. Premium is a monthly subscription you can cancel any time.",
  alternates: { canonical: "/pricing" },
};

const FREE = [
  "Song drafts: title, hook, lyrics, arrangement, key and tempo",
  "The song editor for lyrics, arrangement and production notes",
  "Demo audio from your draft",
  "2 produced songs a day (finished, mixed audio)",
  "The audio editor: trim, fades, gain, speed, mute and solo",
  "Downloads: WAV, lyrics and project brief",
  "Cloud projects when you sign in",
];

// The same benefits the Billing page lists.
const PREMIUM = [
  "Everything in Free",
  "Up to 20 produced songs a day, 120 a month",
  "Unlimited AI-assisted songwriting and production-planning sessions",
  "Priority use of demo-audio generation, multitrack stem editing and export workflows",
  "A dedicated premium lane for collaborator handoff and release prep",
];

function Check() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 10.5 3.5 3.5 7.5-8" /></svg>;
}

export default function PricingPage() {
  return (
    <AiSurface>
      <main className="min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
          <header className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Pricing</p>
            <h1 className="ai-title mx-auto mt-2 w-fit pb-1 text-4xl font-semibold tracking-tight sm:text-5xl">Free to <span className="ai-mark">start</span></h1>
            <p className="mx-auto mt-3 max-w-2xl text-base leading-7 text-slate-600">Use the whole studio for free. Upgrade to Premium when you want more from it.</p>
          </header>

          <div className="grid gap-5 md:grid-cols-2">
            <section aria-labelledby="free" className="ai-card flex flex-col rounded-[2rem] border border-teal-100 bg-white p-7 shadow-sm">
              <h2 id="free" className="text-xl font-semibold text-slate-950">Free</h2>
              <p className="mt-1 text-3xl font-semibold text-teal-950">$0</p>
              <p className="mt-1 text-sm text-slate-500">No card needed</p>
              <ul className="mt-5 flex-1 space-y-2.5 text-sm text-slate-700">
                {FREE.map((item) => <li key={item} className="flex gap-2"><Check />{item}</li>)}
              </ul>
              <div className="mt-6 flex flex-wrap gap-3"><HomeClerkAuthControls nextTarget={STUDIO_HREF} startLabel="Start for free" /></div>
            </section>

            <section aria-labelledby="premium" className="ai-card ai-ring flex flex-col rounded-[2rem] border border-teal-100 bg-white p-7 shadow-sm">
              <h2 id="premium" className="text-xl font-semibold text-slate-950">Premium</h2>
              <p className="mt-1 text-3xl font-semibold text-teal-950">Monthly</p>
              <p className="mt-1 text-sm text-slate-500">The price is shown at checkout, before you pay. Cancel any time.</p>
              <ul className="mt-5 flex-1 space-y-2.5 text-sm text-slate-700">
                {PREMIUM.map((item) => <li key={item} className="flex gap-2"><Check />{item}</li>)}
              </ul>
              <div className="mt-6">
                <a href="/billing" className="inline-block rounded-full bg-teal-600 px-6 py-3 text-sm font-medium text-white hover:bg-teal-700">Get Premium</a>
              </div>
            </section>
          </div>

          <p className="text-center text-sm leading-6 text-slate-600">Payments are handled by Stripe. Manage or cancel Premium from the <a href="/billing" className="font-medium text-teal-800 underline decoration-teal-300 underline-offset-4">Billing page</a>.</p>

          <SiteFooter />
        </div>
      </main>
    </AiSurface>
  );
}