import Link from "next/link";
import WorkspaceSectionNav from "@/components/WorkspaceSectionNav";
import PremiumStudioCard from "@/components/PremiumStudioCard";
import { getOptionalClerkUserId } from "@/lib/clerk";
import { safeGetUserByClerkId } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function WorkspaceToolsPage() {
  const userId = await getOptionalClerkUserId("[WorkspaceToolsPage]");
  const user = userId
    ? await safeGetUserByClerkId({
        clerkUserId: userId,
        select: { isPremium: true },
        createIfMissing: true,
        logLabel: "[WorkspaceToolsPage]",
      })
    : null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8 p-6">
      <WorkspaceSectionNav currentPath="/app/workspace/tools" />

      <section className="rounded-[2rem] border border-amber-200 bg-[linear-gradient(135deg,_#fffbeb_0%,_#ffffff_50%,_#fff7ed_100%)] p-7 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-800">Premium workspace</p>
        <h1 className="mt-3 max-w-4xl text-3xl font-semibold tracking-tight text-slate-950">Keep the premium lane focused on creation, editing, and export.</h1>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-700">
          The main studio now handles song generation, lyric editing, arrangement, audio trims, and downloadable exports on one screen. Premium stays focused on account access and the adjacent tools that support that workflow.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/app/workspace" className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
            Open main studio
          </Link>
          <Link href="/app/workspace/presentations" className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white">
            Open briefs
          </Link>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Included now</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Song drafting</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">Generate a song from a plain-language genre or mood prompt, then edit the title, hook, lyrics, arrangement, and session notes.</p>
        </article>
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Included now</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Audio editing</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">Import a track, trim the section, set fades, adjust gain and playback rate, and download a rendered WAV.</p>
        </article>
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Adjacent tools</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Collaborator handoff</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">Use the briefs page for collaborator handoff, release direction, and deliverable planning when you need more than the central studio editor.</p>
        </article>
      </section>

      <PremiumStudioCard isPremium={Boolean(user?.isPremium)} isSignedIn={Boolean(userId)} />
    </div>
  );
}