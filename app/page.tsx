import Image from "next/image";
import Link from "next/link";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";

export default function Home() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 md:px-6 md:py-12">
      <section className="rounded-[2rem] border border-cyan-200 bg-[linear-gradient(135deg,_#f4fbff_0%,_#ffffff_55%,_#f8fafc_100%)] p-8 shadow-sm">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-cyan-800">Music studio</p>
            <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight text-slate-950 sm:text-5xl">
              One screen for song generation, editing, and download.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-700 sm:text-base">
              Singsong-E is now centered on a simpler studio flow: type the kind of song you want, generate a working draft, edit the production, and export the result.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <HomeClerkAuthControls nextTarget="/app/workspace" />
            </div>
          </div>

          <div className="mx-auto w-full max-w-[320px] lg:mx-0 lg:max-w-[360px]">
            <Image
              src="/singsong-elogo.png"
              alt="Singsong-E logo"
              width={800}
              height={800}
              priority
              className="h-auto w-full"
            />
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <article className="rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">1. Generate</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Type the song you want.</h2>
          <p className="mt-3 text-sm leading-7 text-slate-600">Start with a genre, mood, or scene. The studio drafts the title, hook, lyrics, arrangement, and production checklist.</p>
        </article>
        <article className="rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">2. Edit</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Shape the session.</h2>
          <p className="mt-3 text-sm leading-7 text-slate-600">Rewrite lyrics, adjust sections, tighten mix notes, and keep the arrangement and artwork direction in one place.</p>
        </article>
        <article className="rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">3. Export</p>
          <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-950">Download the result.</h2>
          <p className="mt-3 text-sm leading-7 text-slate-600">Import a track, trim and fade it, then export an edited WAV plus lyrics and a production brief.</p>
        </article>
      </section>
    </div>
  );
}
