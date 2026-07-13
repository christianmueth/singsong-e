"use client";

import Link from "next/link";

export default function NavBar() {
  return (
    <header className="sticky top-0 z-50 border-b border-cyan-100 bg-white/90 backdrop-blur">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 md:px-6">
        <Link href="/" className="text-lg font-semibold text-slate-950">
          Singsong-E
        </Link>

        <div className="flex items-center gap-3 text-sm text-slate-600">
          <Link href="/app/workspace" className="rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1.5 font-medium text-cyan-900 hover:bg-cyan-100">
            Studio
          </Link>
          <Link href="/app/workspace/whiteboard" className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-medium text-emerald-900 hover:bg-emerald-100">
            Whiteboard
          </Link>
        </div>
      </nav>
    </header>
  );
}
