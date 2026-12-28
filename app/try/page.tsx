import type { Metadata } from "next";
import AiSurface from "@/components/AiSurface";
import SiteFooter from "@/components/SiteFooter";
import TrySketch from "@/components/try/TrySketch";

export const metadata: Metadata = {
  title: { absolute: "Try SingSong-E free: make a song sketch | AI music studio" },
  description: "Describe a song in a few words and hear an 8-bar sketch with drums, bass, chords and a melody, written by AI. No account needed.",
  alternates: { canonical: "/try" },
};

export default function TryPage() {
  return (
    <AiSurface>
      <main className="min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8">
          <header className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">Try it free</p>
            <h1 className="ai-title mx-auto mt-2 w-fit pb-1 text-4xl font-semibold tracking-tight sm:text-5xl">Hear a song idea in seconds</h1>
            <p className="mx-auto mt-3 max-w-2xl text-base leading-7 text-slate-600">
              Type the kind of song you want. The AI picks a tempo, key and chords and writes drums, bass, chords and a melody that play together. No account needed.
            </p>
          </header>
          <TrySketch />
          <SiteFooter />
        </div>
      </main>
    </AiSurface>
  );
}
