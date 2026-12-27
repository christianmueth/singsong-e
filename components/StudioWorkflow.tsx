/**
 * "How SingSong-E works" on the homepage and About page: one song taken from an idea to a download,
 * in three phases, laid out like Mate-E's Do, Plan, Capture walkthrough. Each phase's `icon` is the
 * path of a 24x24 outline icon, the same one the studio's tabs use.
 */
export type WorkflowPhase = { id: string; name: string; purpose: string; icon: string; steps: Array<{ title: string; text: string }> };

export const WORKFLOW: WorkflowPhase[] = [
  {
    id: "write",
    name: "Write",
    purpose: "Describe the song",
    icon: "M12 3v12m0 0a3 3 0 1 1-3-3m3 3V7l6-2v8m0 0a3 3 0 1 1-3-3",
    steps: [
      { title: "Describe a song in a few words", text: "Type a genre, mood or scene, such as \u201cmoody synth-pop breakup anthem\u201d. Add references, themes or energy notes if you have them." },
      { title: "Get a full draft", text: "SingSong-E writes the title, hook, lyrics for each section, the arrangement, key, tempo and sonic palette, ready to change." },
    ],
  },
  {
    id: "edit",
    name: "Edit",
    purpose: "Shape the session",
    icon: "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Zm9.5-12.5 3 3",
    steps: [
      { title: "Edit it like a session file", text: "Rewrite lyrics, adjust the arrangement section by section, and keep sound, mix and artwork notes beside them." },
      { title: "Hear a demo", text: "Generate demo audio from the draft, from a 12-second teaser to a 56-second cinematic cut, and try variations." },
    ],
  },
  {
    id: "export",
    name: "Export",
    purpose: "Take it with you",
    icon: "M12 4v11m0 0-4-4m4 4 4-4M5 19h14",
    steps: [
      { title: "Trim and polish a track", text: "Import your own audio or use the demo. Trim it, add fades, set the gain and speed, and mute or solo layers." },
      { title: "Download the result", text: "Save a rendered WAV with the lyrics and a project brief, and keep the project in the cloud to pick up later." },
    ],
  },
];

export default function StudioWorkflow({ phases = WORKFLOW }: { phases?: WorkflowPhase[] }) {
  let number = 0;
  const total = phases.reduce((sum, phase) => sum + phase.steps.length, 0);
  return (
    <ol className="mx-auto grid w-full max-w-5xl gap-4 md:grid-cols-3">
      {phases.map((phase) => (
        <li key={phase.id} className="ai-card flex flex-col rounded-[2rem] border border-teal-100 bg-white p-5 text-left shadow-[0_24px_80px_rgba(15,118,110,0.08)] sm:p-6">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-600 to-indigo-500 text-white shadow-md">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d={phase.icon} /></svg>
            </span>
            <span>
              <span className="block text-lg font-semibold leading-tight text-teal-950">{phase.name}</span>
              <span className="block text-xs text-slate-500">{phase.purpose}</span>
            </span>
          </div>
          <ol className="mt-4 space-y-4 border-t border-teal-50 pt-4">
            {phase.steps.map((step) => {
              number += 1;
              return (
                <li key={step.title}>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Step {number} of {total}</p>
                  <h3 className="mt-1 text-base font-semibold leading-snug text-teal-950">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-slate-600">{step.text}</p>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}