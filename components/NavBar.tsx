"use client";

import Link from "next/link";
import NavBarClerkControls from "@/components/NavBarClerkControls";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default function NavBar() {
  return (
    <header className="sticky top-0 z-50 border-b border-cyan-100 bg-white/90 backdrop-blur">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 md:px-6">
        <Link href="/" className="text-lg font-semibold text-slate-950">
          Singsong-E
        </Link>

        <div className="flex items-center gap-3 text-sm text-slate-600">
          {hasClerkEnv ? (
            <NavBarClerkControls />
          ) : (
            <>
              <Link href="/app/workspace" className="rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1.5 font-medium text-cyan-900 hover:bg-cyan-100">
                Studio
              </Link>
              <Link href="/app/workspace/tools" className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100">
                Premium
              </Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
