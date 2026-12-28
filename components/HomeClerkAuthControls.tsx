"use client";

import Link from "next/link";
import { SignInButton, SignUpButton, SignedIn, SignedOut } from "@clerk/nextjs";
import { STUDIO_HREF } from "@/lib/site";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
const PRIMARY = "rounded-full bg-teal-600 px-6 py-3 text-sm font-medium text-white hover:bg-teal-700";
const SECONDARY = "rounded-full border border-teal-200 bg-white px-6 py-3 text-sm font-medium text-teal-900 hover:bg-teal-50";
// On the dark homepage stage: a mint button and a see-through one.
const PRIMARY_DARK = "rounded-full border border-teal-200 bg-teal-300 px-6 py-3 text-sm font-semibold text-slate-950 hover:bg-teal-200";
const SECONDARY_DARK = "rounded-full border border-white/30 bg-white/5 px-6 py-3 text-sm font-medium text-white hover:bg-white/10";

export default function HomeClerkAuthControls({
  nextTarget,
  startLabel = "Start creating for free",
  tone = "light",
  openHref = STUDIO_HREF,
  openLabel = "Open the studio",
}: {
  nextTarget: string;
  startLabel?: string;
  tone?: "light" | "dark";
  /** Where the button goes for someone already signed in. */
  openHref?: string;
  openLabel?: string;
}) {
  const PRIMARY_CLASS = tone === "dark" ? PRIMARY_DARK : PRIMARY;
  const SECONDARY_CLASS = tone === "dark" ? SECONDARY_DARK : SECONDARY;
  if (!hasClerkEnv) {
    return <Link href={nextTarget} className={PRIMARY_CLASS}>{startLabel}</Link>;
  }

  return (
    <>
      <SignedOut>
        <SignUpButton mode="modal" forceRedirectUrl={nextTarget} signInForceRedirectUrl={nextTarget}>
          <button className={PRIMARY_CLASS}>{startLabel}</button>
        </SignUpButton>
        <SignInButton mode="modal" forceRedirectUrl={nextTarget} signUpForceRedirectUrl={nextTarget}>
          <button className={SECONDARY_CLASS}>Sign in</button>
        </SignInButton>
      </SignedOut>

      <SignedIn>
        {/* Full page load so the server sees a freshly synced session. */}
        <a href={openHref} className={PRIMARY_CLASS}>{openLabel}</a>
      </SignedIn>
    </>
  );
}