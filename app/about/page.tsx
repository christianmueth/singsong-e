import type { Metadata } from "next";
import type { ReactNode } from "react";
import AiSurface from "@/components/AiSurface";
import FounderCard from "@/components/FounderCard";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import Reveal from "@/components/Reveal";
import SiteFooter from "@/components/SiteFooter";
import StudioWorkflow from "@/components/StudioWorkflow";
import { STUDIO_HREF } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "About SingSong-E | AI music studio" },
  description: "What SingSong-E does: AI song drafts, demo audio, an audio editor, downloads and creative briefs, and who builds it.",
  alternates: { canonical: "/about" },
};

const FEATURES: Array<{ title: string; icon: string; children: ReactNode }> = [
  {
    title: "Song drafts from a few words",
    icon: "M12 3v12m0 0a3 3 0 1 1-3-3m3 3V7l6-2v8m0 0a3 3 0 1 1-3-3",
    children: "Name a genre, a mood or a scene and SingSong-E writes the title, hook, lyrics for each section, the arrangement, key, tempo and sonic palette.",
  },
  {
    title: "A song editor",
    icon: "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Zm9.5-12.5 3 3",
    children: "Rewrite lyrics, adjust each arrangement section, and keep sound, arrangement, mix and artwork notes in one place.",
  },
  {
    title: "Demo audio",
    icon: "M3 12h2l2-6 4 12 4-9 2 3h4",
    children: "Generate a demo from the draft, from a 12-second teaser to a 56-second cinematic cut, and try focused or wide variations.",
  },
  {
    title: "An audio editor",
    icon: "M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4",
    children: "Import a track or use the demo, then trim it, add fades, set the gain and speed, and mute or solo layers.",
  },
  {
    title: "Downloads and cloud projects",
    icon: "M12 4v11m0 0-4-4m4 4 4-4M5 19h14",
    children: "Download a rendered WAV, the lyrics and a project brief. Signed in, save projects and open them again later.",
  },
  {
    title: "Creative briefs",
    icon: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
    children: "Generate an outline for a release or a collaborator handoff, edit it yourself, and download it as Markdown or PowerPoint.",
  },
];

export default function AboutPage() {
  return (
    <AiSurface>
      <main className="min-h-[calc(100vh-64px)] px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-10">
          <header className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">About</p>
            <h1 className="ai-title mx-auto mt-2 w-fit pb-1 text-4xl font-semibold tracking-tight sm:text-5xl">An AI music studio on one screen</h1>
            <p className="mx-auto mt-3 max-w-2xl text-base leading-7 text-slate-600">
              SingSong-E takes a song from an idea to a download: it drafts the words and structure, gives you a demo to hear, and lets you edit and export the audio, without switching tools.
            </p>
          </header>

          <section aria-labelledby="studio" className="w-full">
            <h2 id="studio" className="mb-5 text-center text-2xl font-semibold tracking-tight text-teal-950 sm:text-3xl">What&apos;s in the studio</h2>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => (
                <li key={feature.title} className="ai-card glow-card rounded-[1.75rem] border border-teal-100 bg-white p-6 shadow-sm">
                  <span aria-hidden="true" className="glow-card-icon flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d={feature.icon} /></svg>
                  </span>
                  <h3 className="mt-4 text-lg font-semibold text-slate-950">{feature.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-slate-600">{feature.children}</p>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="how-it-works" className="w-full">
            <Reveal>
              <h2 id="how-it-works" className="mb-2 text-center text-2xl font-semibold tracking-tight text-teal-950 sm:text-3xl">How it works</h2>
              <p className="mx-auto mb-6 max-w-2xl text-center text-sm leading-6 text-slate-600 sm:text-base">Write, Edit, Export: one song from an idea to a download.</p>
            </Reveal>
            <Reveal className="w-full"><StudioWorkflow /></Reveal>
          </section>

          <Reveal className="w-full"><FounderCard /></Reveal>

          <section className="ai-card ai-ring flex w-full flex-col items-center gap-4 rounded-[2rem] border border-teal-100 bg-white p-8 text-center shadow-sm">
            <h2 className="text-2xl font-semibold tracking-tight text-teal-950">Make your first song</h2>
            <p className="max-w-xl text-sm leading-6 text-slate-600">Free to start. Type the kind of song you want and see the draft in seconds.</p>
            <div className="flex flex-wrap justify-center gap-3"><HomeClerkAuthControls nextTarget={STUDIO_HREF} /></div>
          </section>

          <SiteFooter />
        </div>
      </main>
    </AiSurface>
  );
}