"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { STUDIO_HREF } from "@/lib/site";

const NavBarClerkControls = dynamic(() => import("@/components/NavBarClerkControls"), { ssr: false });

/** The top bar, laid out as on Mate-E: the name on the left, the site links and sign-in on the right. */
export default function NavBar() {
  const hasClerk = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

  return (
    <header className="sticky top-0 z-50 border-b border-teal-100 bg-white/70 backdrop-blur-xl">
      <nav className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex shrink-0 items-center gap-2 whitespace-nowrap text-lg leading-9 sm:text-xl">
          <Image src="/singsong-elogo.png" alt="" width={36} height={36} className="h-8 w-8 sm:h-9 sm:w-9" priority />
          <span className="font-display font-semibold text-teal-900">SingSong<span className="text-teal-500 saber-text">-E</span></span>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link href="/about" className="hidden text-sm text-slate-600 hover:text-teal-900 sm:inline">About</Link>
          {hasClerk ? null : <Link href="/pricing" className="text-sm text-slate-600 hover:text-teal-900">Pricing</Link>}
          <Link href="/support" className="hidden text-sm text-slate-600 hover:text-teal-900 sm:inline">Support</Link>
          {hasClerk ? (
            <NavBarClerkControls />
          ) : (
            <Link href={STUDIO_HREF} className="nav-glow rounded-full bg-teal-700 px-3 py-1.5 text-sm text-white">Open studio</Link>
          )}
        </div>
      </nav>
    </header>
  );
}