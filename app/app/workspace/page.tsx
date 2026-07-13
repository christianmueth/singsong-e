import Link from "next/link";
import WorkspaceSectionNav from "@/components/WorkspaceSectionNav";

export const dynamic = "force-dynamic";

const instructionalChatLaunchers = [
  {
    title: "Write the next section",
    description: "Use the workspace as a lyric and concept room for shaping the next verse, hook, or rewrite pass.",
    href: "/app/workspace?workspaceMode=instructional-chat&starterPrompt=Help%20me%20write%20the%20next%20section%20of%20this%20song%20and%20keep%20the%20tone%2C%20imagery%2C%20and%20structure%20consistent.&reason=Start%20in%20the%20studio%20workspace%20before%20branching%20into%20visual%20tools.",
  },
  {
    title: "Plan the production session",
    description: "Turn the workspace into a guided planning layer for arrangement, sound-design tasks, revision passes, and next decisions.",
    href: "/app/workspace?workspaceMode=instructional-chat&starterPrompt=Plan%20a%2090-minute%20music%20production%20session%20using%20my%20current%20ideas%2C%20references%2C%20and%20unfinished%20sections.&reason=Use%20the%20studio%20workspace%20as%20the%20central%20production%20controller.",
  },
  {
    title: "Organize references and notes",
    description: "Use the workspace to turn scattered reference tracks, lyric notes, and production ideas into one usable project plan.",
    href: "/app/workspace?workspaceMode=instructional-chat&starterPrompt=Help%20me%20turn%20my%20reference%20tracks%2C%20lyric%20notes%2C%20and%20session%20ideas%20into%20a%20clear%20music%20project%20plan%20with%20next%20steps.&reason=The%20studio%20workspace%20should%20unify%20notes%2C%20references%2C%20and%20future%20tools.",
  },
];

const expansionRoadmap = [
  {
    stage: "Available Now",
    title: "Session Planning",
    body: "This is the first studio layer: persistent, context-aware guidance that carries continuity across project notes, revisions, and future tools.",
  },
  {
    stage: "Next",
    title: "Whiteboard + Arrangement Mapping",
    body: "Section maps, signal flow sketches, staging notes, and diagram overlays should extend the workspace without the AI operating it for the user.",
  },
  {
    stage: "After That",
    title: "Creative Brief Builder",
    body: "Brief support should grow from notes, stems, transcripts, and workspace threads into editable outlines, release plans, visuals, and handoff guidance.",
  },
];

export default function WorkspacePage() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8 p-6">
      <WorkspaceSectionNav currentPath="/app/workspace" />

      <section className="rounded-[2rem] border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-cyan-50 p-7 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">Studio workspace</p>
        <h1 className="mt-3 max-w-4xl text-3xl font-semibold tracking-tight text-slate-950">A music-production workspace starts with session planning.</h1>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-700">
          The planning layer should unify writing, arrangement work, revision memory, whiteboard work, and later brief-building. Singsong-E assists the studio, but it does not operate the session for you.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={instructionalChatLaunchers[0].href} className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
            Start writing session
          </Link>
          <Link href="/app" className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white">
            Back to studio home
          </Link>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        {instructionalChatLaunchers.map((launcher) => (
          <div key={launcher.title} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Workspace chat starter</p>
            <h2 className="mt-3 text-xl font-semibold text-slate-950">{launcher.title}</h2>
            <p className="mt-3 text-sm leading-7 text-slate-700">{launcher.description}</p>
            <Link href={launcher.href} className="mt-5 inline-flex rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">
              Open in studio
            </Link>
          </div>
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-800">Separate workspace section</p>
          <h2 className="mt-3 text-xl font-semibold text-slate-950">Whiteboard + arrangement mapping</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">
            This lives as its own studio page so arrangement structure, signal flow, and scene mapping do not get collapsed into text-only planning.
          </p>
          <Link href="/app/workspace/whiteboard" className="mt-5 inline-flex rounded-full border border-emerald-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white">
            Open whiteboard section
          </Link>
        </div>

        <div className="rounded-3xl border border-violet-200 bg-violet-50 p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-800">Separate workspace section</p>
          <h2 className="mt-3 text-xl font-semibold text-slate-950">Creative brief builder</h2>
          <p className="mt-3 text-sm leading-7 text-slate-700">
            This also gets its own studio page so client briefs, release notes, and creative direction grow from project context rather than from generic note flows.
          </p>
          <Link href="/app/workspace/presentations" className="mt-5 inline-flex rounded-full border border-violet-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white">
            Open presentation section
          </Link>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-lime-50 p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Implementation order</p>
          <ol className="mt-4 space-y-4 text-sm leading-7 text-slate-700">
            <li>
              <span className="font-semibold text-slate-950">1. Session planning first.</span> It centralizes continuity and gives the rest of the studio a natural interaction layer.
            </li>
            <li>
              <span className="font-semibold text-slate-950">2. Whiteboard + arrangement mapping second.</span> This adds visual structure, diagramming, overlays, and section mapping without handing control to the AI.
            </li>
            <li>
              <span className="font-semibold text-slate-950">3. Creative brief builder third.</span> That should extend from notes, transcripts, summaries, and workspace threads into editable, human-authored handoff material.
            </li>
          </ol>
        </div>

        <div className="rounded-3xl border border-violet-200 bg-violet-50 p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-800">Workspace roadmap</p>
          <div className="mt-4 space-y-4">
            {expansionRoadmap.map((item) => (
              <div key={item.title} className="rounded-2xl border border-violet-200 bg-white/80 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-violet-700">{item.stage}</p>
                <h3 className="mt-2 text-base font-semibold text-slate-950">{item.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-700">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}