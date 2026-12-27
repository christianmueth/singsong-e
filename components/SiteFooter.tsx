import Link from "next/link";
import { SITE_NAME } from "@/lib/site";

/** Links at the foot of the public pages, as on Mate-E. */
export function SiteLinks({ showHome = true, className = "" }: { showHome?: boolean; className?: string }) {
  return (
    <nav aria-label="Site" className={`flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-slate-500 ${className}`}>
      {showHome ? <Link href="/" className="hover:text-slate-900">Home</Link> : null}
      <Link href="/about" className="hover:text-slate-900">About</Link>
      <Link href="/pricing" className="hover:text-slate-900">Pricing</Link>
      <Link href="/support" className="hover:text-slate-900">Support</Link>
      <a href="https://muonmechatronics.com" className="hover:text-slate-900">Muon Mechatronics</a>
    </nav>
  );
}

export default function SiteFooter({ showHome = true }: { showHome?: boolean }) {
  return (
    <footer className="w-full pb-2">
      <SiteLinks showHome={showHome} />
      <p className="mt-2 text-center text-xs text-slate-400">&copy; {new Date().getFullYear()} {SITE_NAME}, by Muon Mechatronics</p>
    </footer>
  );
}