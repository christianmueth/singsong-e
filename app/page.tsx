import Link from "next/link";

const productionLanes = [
  {
    title: "Song ideas to structured sessions",
    body: "Capture rough concepts, references, and voice notes, then turn them into a focused production plan before the idea goes cold.",
  },
  {
    title: "Arrangement and revision memory",
    body: "Keep continuity across hooks, verse rewrites, sound-design notes, and next-pass decisions instead of restarting each session from scratch.",
  },
  {
    title: "Visual planning for the studio",
    body: "Use the workspace, whiteboard, and presentation surfaces to map sections, production choices, and release prep in one place.",
  },
];

const workflowSteps = [
  "Drop in lyrics, reference notes, transcripts, or source files to start a project workspace.",
  "Use guided chat to shape writing, arrangement, and production decisions for the next work block.",
  "Move into whiteboard and presentation views when you need visual planning, structure, or shareable direction.",
];

export default function Home() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-6 md:px-6 md:py-10">
      <section className="overflow-hidden rounded-[2rem] border border-cyan-200 bg-[radial-gradient(circle_at_top_left,_rgba(14,165,233,0.22),_transparent_30%),radial-gradient(circle_at_bottom_right,_rgba(34,197,94,0.18),_transparent_28%),linear-gradient(135deg,_#f4fbff_0%,_#ffffff_45%,_#f4fff7_100%)] p-6 shadow-[0_24px_80px_rgba(15,23,42,0.08)] sm:p-8">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-4xl">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-cyan-800">Music Production Workspace</p>
            <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight text-slate-950 sm:text-5xl">
              Build songs with a workspace that remembers the session, not just the prompt.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-700 sm:text-base">
              Singsong-E is positioned as a music-production copilot for idea capture, arrangement planning, lyric development, and session continuity across your projects.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/sign-up" className="rounded-full bg-slate-950 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800">
                Start a workspace
              </Link>
              <Link href="/app/workspace" className="rounded-full border border-slate-300 bg-white/90 px-5 py-2.5 text-sm font-medium text-slate-900 hover:bg-white">
                Open production workspace
              </Link>
            </div>
          </div>

          <div className="w-full max-w-md rounded-[1.5rem] border border-white/70 bg-white/80 p-5 shadow-sm backdrop-blur">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Studio flow</p>
            <div className="mt-4 space-y-3">
              {workflowSteps.map((step, index) => (
                <div key={step} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 text-slate-700">
                  <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-cyan-100 text-xs font-semibold text-cyan-800">
                    {index + 1}
                  </span>
                  {step}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        {productionLanes.map((lane) => (
          <article key={lane.title} className="rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-semibold tracking-tight text-slate-950">{lane.title}</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600">{lane.body}</p>
          </article>
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
        <div className="rounded-[1.75rem] border border-emerald-200 bg-[linear-gradient(135deg,_#f0fdf4_0%,_#ffffff_55%,_#ecfeff_100%)] p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">Current product surface</p>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-950">The workspace already supports structured creative sessions.</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">
            Today&apos;s shipped surfaces are a persistent workspace, guided planning, visual whiteboard, and creative briefs. The app still needs deeper music-specific behavior, but the public site now stays focused on production work instead of unrelated demos.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/app" className="rounded-full border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-emerald-50">
              Open app shell
            </Link>
            <Link href="/app/workspace/whiteboard" className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">
              Whiteboard view
            </Link>
            <Link href="/app/workspace/presentations" className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">
              Briefs view
            </Link>
          </div>
        </div>

        <div className="rounded-[1.75rem] border border-amber-200 bg-[linear-gradient(135deg,_#fff7ed_0%,_#ffffff_55%,_#fffbeb_100%)] p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">Creative focus</p>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-950">Keep the surface narrow: song ideas, structure, notes, and session continuity.</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">
            The app should feel like a studio workspace, not a pile of unrelated prototypes. Public routes now stay centered on project planning, whiteboarding, and deliverable prep.
          </p>
          <Link href="/sign-up" className="mt-5 inline-flex rounded-full border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 hover:bg-amber-50">
            Create an account
          </Link>
        </div>
      </section>
    </div>
  );
}
