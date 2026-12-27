import Link from "next/link";
import AiSurface from "@/components/AiSurface";
import WorkspaceSectionNav from "@/components/WorkspaceSectionNav";
import WorkspacePresentationPlanner from "@/components/WorkspacePresentationPlanner";

export const dynamic = "force-dynamic";

const presentationOutputs = [
  "Editable project brief instead of locked automation.",
  "Section-by-section release, arrangement, or session outline.",
  "Talking points for collaborators, clients, or vocal sessions.",
  "Suggested visuals and exports while preserving human authorship.",
];

const presentationInputs = [
  "Workspace notes",
  "Project references",
  "Session summaries",
  "Transcripts",
  "PDFs",
  "Studio chat threads",
];

export default function WorkspacePresentationsPage() {
  return (
    <AiSurface className="ai-stagger mx-auto flex max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <WorkspaceSectionNav currentPath="/app/workspace/presentations" />

      <section className="ai-card rounded-[2rem] border border-teal-100 bg-white p-7 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Briefs</p>
        <h2 className="ai-title mt-3 w-fit pb-1 text-3xl font-semibold tracking-tight">Creative briefs belong in the studio, not in a generic document flow.</h2>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-700">
          This section should extend from notes, workspace context, and source materials into guided release briefs, collaborator handoff docs, and session recaps. The product should help structure the material without auto-authoring the whole thing.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/app/workspace?workspaceMode=instructional-chat&starterPrompt=Help%20me%20build%20a%20creative%20brief%20from%20my%20current%20workspace%20materials%2C%20with%20project%20goals%2C%20session%20notes%2C%20collaborator%20guidance%2C%20and%20suggested%20visuals.&reason=Creative%20briefs%20should%20be%20a%20guided%20studio%20feature%20separate%20from%20generic%20documents."
            className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Start brief planning
          </Link>
          <Link href="/app/workspace" className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white">
            Back to studio hub
          </Link>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="ai-card rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Best starting materials</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {presentationInputs.map((item) => (
              <span key={item} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-700">
                {item}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-teal-100 bg-teal-50/60 p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-800">What the output should include</p>
          <div className="mt-4 space-y-3">
            {presentationOutputs.map((item) => (
              <div key={item} className="rounded-2xl border border-teal-100 bg-white/80 px-4 py-3 text-sm leading-6 text-slate-700">
                {item}
              </div>
            ))}
          </div>
        </div>
      </section>

      <WorkspacePresentationPlanner />
    </AiSurface>
  );
}