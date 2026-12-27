/**
 * "How SingSong-E works" on the homepage and About page: one song taken from an idea to a download,
 * shown as a six-track "tracklist". Each step belongs to a phase: Write, Edit or Export.
 */
export type WorkflowStep = { phase: "Write" | "Edit" | "Export"; title: string; text: string };

export const WORKFLOW: WorkflowStep[] = [
  { phase: "Write", title: "Describe a song in a few words", text: "Type a genre, mood or scene, such as \u201cmoody synth-pop breakup anthem\u201d. Add references, themes or energy notes if you have them." },
  { phase: "Write", title: "Get a full draft", text: "SingSong-E writes the title, hook, lyrics for each section, the arrangement, key, tempo and sonic palette, ready to change." },
  { phase: "Edit", title: "Edit it like a session file", text: "Rewrite lyrics, adjust the arrangement section by section, and keep sound, mix and artwork notes beside them." },
  { phase: "Edit", title: "Hear a demo", text: "Generate demo audio from the draft, from a 12-second teaser to a 56-second cinematic cut, and try variations." },
  { phase: "Export", title: "Trim and polish a track", text: "Import your own audio or use the demo. Trim it, add fades, set the gain and speed, and mute or solo layers." },
  { phase: "Export", title: "Download the result", text: "Save a rendered WAV with the lyrics and a project brief, and keep the project in the cloud to pick up later." },
];

const PHASE_STYLE: Record<WorkflowStep["phase"], string> = {
  Write: "bg-teal-50 text-teal-800 border-teal-200",
  Edit: "bg-violet-50 text-violet-700 border-violet-200",
  Export: "bg-amber-50 text-amber-800 border-amber-200",
};

export default function StudioWorkflow({ steps = WORKFLOW }: { steps?: WorkflowStep[] }) {
  return (
    <div className="ai-card mx-auto w-full max-w-5xl rounded-[1.75rem] border border-slate-200 bg-white p-2 text-left shadow-sm sm:p-3">
      <ol className="grid md:grid-cols-2">
        {steps.map((step, index) => (
          <li key={step.title} className="group flex gap-4 rounded-2xl p-4 transition-colors hover:bg-teal-50/60 sm:p-5">
            <span aria-hidden="true" className="font-display w-9 shrink-0 text-2xl font-semibold leading-7 text-slate-300 transition-colors group-hover:text-teal-500">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold leading-snug text-slate-950">{step.title}</h3>
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] ${PHASE_STYLE[step.phase]}`}>{step.phase}</span>
              </span>
              <p className="mt-1 text-sm leading-6 text-slate-600">{step.text}</p>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
