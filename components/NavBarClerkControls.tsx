"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { STUDIO_HREF } from "@/lib/site";

export default function NavBarClerkControls() {
  return (
    <>
      <SignedIn>
        <Link href={STUDIO_HREF} className="nav-glow rounded-full bg-teal-700 px-3 py-1.5 text-sm text-white">
          Studio
        </Link>
        <Link href="/app/workspace/tools" className="nav-glow hidden rounded-full border border-teal-200 bg-white px-3 py-1.5 text-sm text-teal-900 sm:inline-block">
          Premium
        </Link>
      </SignedIn>

      <Suspense fallback={<SignedOutAuthButtons nextTarget={STUDIO_HREF} />}>
        <SignedOutAuthButtonsFromLocation />
      </Suspense>

      <SignedIn>
        <UserButton afterSignOutUrl="/" />
      </SignedIn>
    </>
  );
}

function SignedOutAuthButtonsFromLocation() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return <SignedOutAuthButtons nextTarget={buildAuthRedirectTarget(pathname, searchParams)} />;
}

function SignedOutAuthButtons({ nextTarget }: { nextTarget: string }) {
  return (
    <SignedOut>
      {/* Visitors see the plans before they sign up. */}
      <Link href="/pricing" className="hidden text-sm text-slate-600 hover:text-teal-900 sm:inline">
        Pricing
      </Link>
      <SignInButton mode="modal" forceRedirectUrl={nextTarget} signUpForceRedirectUrl={nextTarget}>
        <button className="nav-glow whitespace-nowrap rounded-full bg-teal-700 px-3 py-1.5 text-sm text-white">Sign in</button>
      </SignInButton>
      <SignUpButton mode="modal" forceRedirectUrl={nextTarget} signInForceRedirectUrl={nextTarget}>
        <button className="nav-glow whitespace-nowrap rounded-full border border-teal-200 bg-white px-3 py-1.5 text-sm text-teal-900"><span className="sm:hidden">Sign up</span><span className="hidden sm:inline">Create account</span></button>
      </SignUpButton>
    </SignedOut>
  );
}

function buildAuthRedirectTarget(pathname: string, searchParams: ReturnType<typeof useSearchParams>) {
  if (pathname === "/") return normalizeNextTarget(searchParams.get("next"));
  const query = searchParams.toString();
  return normalizeNextTarget(query ? `${pathname}?${query}` : pathname);
}

function normalizeNextTarget(value: string | null | undefined) {
  const trimmed = String(value || "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return STUDIO_HREF;
  return trimmed;
}