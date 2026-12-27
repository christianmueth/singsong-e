import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import AiSurface from "@/components/AiSurface";
import FounderCard from "@/components/FounderCard";
import SiteFooter from "@/components/SiteFooter";
import { SUPPORT_EMAIL } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "Support and Contact | SingSong-E" },
  description: "Get help with SingSong-E: email the founder directly, manage or cancel Premium, and see who builds SingSong-E.",
  alternates: { canonical: "/support" },
};

const CARD = "ai-card rounded-[2rem] border border-teal-100 bg-white p-7 shadow-sm";

function Help({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white/90 p-5">
      <h3 className="text-base font-semibold text-slate-950">{title}</h3>
      <p className="mt-1.5 text-sm leading-6 text-slate-700 [&_a]:font-medium [&_a]:text-teal-700 [&_a]:underline [&_a]:underline-offset-4">{children}</p>
    </div>
  );
}

export default function SupportPage() {
  return (
    <AiSurface>
      <main className="min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
          <header className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Support</p>
            <h1 className="ai-title mx-auto mt-2 w-fit pb-1 text-4xl font-semibold tracking-tight sm:text-5xl">How can we <span className="ai-mark">help</span>?</h1>
            <p className="mx-auto mt-3 max-w-2xl text-base leading-7 text-slate-600">
              SingSong-E is a small product built by a real person. Questions, bugs and ideas all go straight to the founder.
            </p>
          </header>

          <section aria-labelledby="contact" className={`${CARD} text-center`}>
            <h2 id="contact" className="text-xl font-semibold text-slate-950">Email support</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-700">
              Write from the email address you sign in with, so we can find your account. For a bug, say what you clicked and what happened, and add a screenshot if you can.
            </p>
            <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("SingSong-E support")}`} className="mt-5 inline-block break-all rounded-full bg-gradient-to-r from-teal-900 to-teal-600 px-6 py-3 text-sm font-medium text-white shadow-sm">
              {SUPPORT_EMAIL}
            </a>
          </section>

          <FounderCard />

          <section aria-labelledby="common">
            <h2 id="common" className="text-center text-xl font-semibold text-slate-950">Common questions</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Help title="What does it cost?">
                The studio is free to start, with no card needed. Premium is a monthly subscription. See both plans on the <Link href="/pricing">pricing page</Link>.
              </Help>
              <Help title="Change or cancel Premium">
                Open the <Link href="/billing">Billing page</Link> while signed in and go to the secure Stripe billing portal from there. You can cancel at any time.
              </Help>
              <Help title="Demo audio didn't generate">
                Try again in a minute, or pick a shorter length. If it keeps failing, email us the song idea you used and the time it happened.
              </Help>
              <Help title="Delete a project">
                In the studio, open Cloud projects and press Delete next to the project. Email us if you want everything in your account removed.
              </Help>
            </div>
          </section>

          <SiteFooter />
        </div>
      </main>
    </AiSurface>
  );
}