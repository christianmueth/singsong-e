import type { Metadata } from "next";
import AiSurface from "@/components/AiSurface";
import TimelineEditor from "@/components/timeline/TimelineEditor";

export const metadata: Metadata = {
  title: "Studio",
  robots: { index: false },
};

/** The studio: the multitrack timeline. */
export default function WorkspacePage() {
  return (
    <AiSurface className="mx-auto flex max-w-[1400px] flex-col gap-5 p-4 sm:p-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Studio</p>
        <h1 className="ai-title mt-1 text-3xl font-semibold tracking-tight">Make a song</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Press <span className="font-medium">Start a song</span> and describe it in a few words to get an 8-bar sketch or a full song with drums, bass, chords and melody. Or import or record audio, press <span className="font-medium">New MIDI clip</span> to write notes for any of 71 instruments (pianos, guitars, strings, brass, synths and drum kits, 13 of them real recordings), or <span className="font-medium">Generate a part</span> to have the AI write one that fits your song. Cut, trim, fade, loop and mix it all, and export a WAV. Select a clip and press <span className="font-medium">Split into stems</span> to pull out vocals, drums and bass. Click beside a track&apos;s name to select it, and press Delete to remove it with its clips.
        </p>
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
