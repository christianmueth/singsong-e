"use client";

import Link from "next/link";
import { SignInButton, SignUpButton, SignedIn, SignedOut } from "@clerk/nextjs";
import { STUDIO_HREF } from "@/lib/site";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
const PRIMARY = "rounded-full bg-teal-600 px-6 py-3 text-sm font-medium text-white hover:bg-teal-700";
const SECONDARY = "rounded-full border border-teal-200 bg-white px-6 py-3 text-sm font-medium text-teal-900 hover:bg-teal-50";

export default function HomeClerkAuthControls({ nextTarget, startLabel = "Start creating for free" }: { nextTarget: string; startLabel?: string }) {
  if (!hasClerkEnv) {
    return <Link href={nextTarget} className={PRIMARY}>{startLabel}</Link>;
  }

  return (
    <>
      <SignedOut>
        <SignUpButton mode="modal" forceRedirectUrl={nextTarget} signInForceRedirectUrl={nextTarget}>
          <button className={PRIMARY}>{startLabel}</button>
        </SignUpButton>
        <SignInButton mode="modal" forceRedirectUrl={nextTarget} signUpForceRedirectUrl={nextTarget}>
          <button className={SECONDARY}>Sign in</button>
        </SignInButton>
      </SignedOut>

      <SignedIn>
        {/* Full page load so the server sees a freshly synced session. */}
        <a href={STUDIO_HREF} className={PRIMARY}>Open the studio</a>
      </SignedIn>
    </>
  );
}