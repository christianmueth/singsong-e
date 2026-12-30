import type { Metadata } from "next";
import Link from "next/link";
import AiSurface from "@/components/AiSurface";
import TimelineEditor from "@/components/timeline/TimelineEditor";

export const metadata: Metadata = {
  title: "Multitrack timeline (beta)",
  robots: { index: false },
};

export default function TimelinePage() {
  return (
    <AiSurface className="mx-auto flex max-w-[1400px] flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Studio · Beta</p>
          <h1 className="ai-title mt-1 text-3xl font-semibold tracking-tight">Multitrack timeline</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            Press <span className="font-medium">Start a song</span> and describe it in a few words to get an 8-bar sketch with drums, bass, chords and melody. Or import or record audio, press <span className="font-medium">New MIDI clip</span> to write notes for any of 71 instruments (pianos, guitars, strings, brass, synths and drum kits, 13 of them real recordings), or <span className="font-medium">Generate a part</span> to have the AI write one that fits your song. Cut, trim, fade, loop and mix it all, and export a WAV. Select a clip and press <span className="font-medium">Split into stems</span> to pull out vocals, drums and bass. Click beside a track&apos;s name to select it, and press Delete to remove it with its clips.
          </p>
        </div>
        <Link href="/app/workspace" className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">Back to the studio</Link>
      </header>
      <TimelineEditor />
      <p className="text-xs leading-5 text-slate-500">
        Projects save automatically in this browser, audio included, and reopen when you come back. They aren&apos;t synced to other devices yet, so export a WAV to keep a copy. Recording uses your browser&apos;s microphone; use headphones so the speakers don&apos;t bleed into the take.
      </p>
      <p className="text-xs leading-5 text-slate-500">
        Recorded instruments use free samples: the Splendid Grand Piano, d_smolken&apos;s basses and the Versilian Community Sample Library and VSCO 2 strings (public domain and CC0), and cello samples by flcellogrl on Freesound (CC-BY 3.0). <a href="/samples/CREDITS.txt" className="underline hover:text-slate-700">Full credits</a>.
      </p>
    </AiSurface>
  );
}