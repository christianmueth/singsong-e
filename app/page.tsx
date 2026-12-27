import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import AiSurface from "@/components/AiSurface";
import FaqSection, { type FaqItem } from "@/components/FaqSection";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import Reveal from "@/components/Reveal";
import RobotText from "@/components/RobotText";
import SiteFooter from "@/components/SiteFooter";
import StudioWorkflow from "@/components/StudioWorkflow";
import { HOME_DESCRIPTION, HOME_TITLE, SITE_NAME, SITE_URL, STUDIO_HREF } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
};

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: SITE_NAME, url: `${SITE_URL}/`, description: HOME_DESCRIPTION },
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: `${SITE_URL}/`, logo: `${SITE_URL}/singsong-elogo.png`, description: HOME_DESCRIPTION },
  ],
};

const HOME_FAQ: FaqItem[] = [
  {
    question: "What is SingSong-E?",
    answer: "SingSong-E is an AI music studio. You describe the song you want, and it drafts the title, hook, lyrics, arrangement and production notes. You edit the draft, generate demo audio, trim and polish a track, and download the result, all on one screen.",
  },
  {
    question: "What does the studio write for me?",
    answer: "From a few words, such as a genre, a mood or a scene, it writes a title, a hook, lyrics for each section, an arrangement with its sections, a key, a tempo and a sonic palette. Everything it writes is yours to change.",
  },
  {
    question: "Can it make audio?",
    answer: "Yes. It can generate demo audio from your draft, from a 12-second teaser to a 56-second cinematic cut, and try variations. The demo loads straight into the audio editor.",
  },
  {
    question: "Can I edit my own recordings?",
    answer: "Yes. Import a track, trim the section you want, add fades, set the gain and playback speed, and mute or solo layers, then download a rendered WAV.",
  },
  {
    question: "What can I download?",
    answer: "A rendered WAV of your edited audio, the lyrics, and a project brief with the arrangement and production notes. The Briefs page also builds an outline for a release or a collaborator handoff that you can download as Markdown or PowerPoint.",
  },
  {
    question: "Do I keep my projects?",
    answer: "Sign in and you can save projects to the cloud, open them again later, start new ones and delete the ones you no longer need.",
  },
  {
    question: "Is SingSong-E free?",
    answer: "Yes, the studio is free to start. Premium is a monthly subscription paid through Stripe, and you can cancel it any time from the billing portal.",
  },
  {
    question: "Who makes SingSong-E?",
    answer: "SingSong-E is made by Muon Mechatronics, the company behind Mate-E, the AI assistant for work.",
  },
];

export default async function Home({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const nextTarget = normalizeNextTarget(next);

  return (
    <AiSurface>
      <main className="flex min-h-[calc(100vh-64px)] flex-col items-center justify-center gap-8 px-6 py-10">
        <section className="ai-card ai-ring mx-auto flex w-full max-w-5xl flex-col items-center gap-5 rounded-[2.5rem] border border-teal-100 bg-white px-4 py-8 text-center shadow-[0_24px_80px_rgba(15,118,110,0.10)] sm:p-12">
          <Image src="/singsong-elogo.png" alt="SingSong-E, a robot singing into a microphone" width={280} height={280} priority className="art-float h-48 w-48 sm:h-64 sm:w-64" />
          <p className="text-lg sm:text-2xl"><RobotText typed delay={900} text="Hi, I'm SingSong-E" /></p>
          <div className="space-y-3">
            <h1 className="ai-title mx-auto w-fit pb-1 text-4xl font-semibold tracking-tight sm:text-6xl">Your AI music studio.</h1>
            <p className="mx-auto max-w-2xl text-base leading-7 text-slate-700 sm:text-xl">Describe a song. Get a draft you can edit, hear and download.</p>
            <p className="mx-auto max-w-2xl text-balance text-sm leading-6 text-slate-600 sm:text-base sm:leading-7">SingSong-E writes the lyrics, hook and arrangement from a few words, generates demo audio, and lets you trim, fade and export the track, all on one screen.</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <HomeClerkAuthControls nextTarget={nextTarget} />
          </div>
        </section>

        <section aria-labelledby="how-it-works" className="w-full">
          <Reveal>
            <h2 id="how-it-works" className="mb-2 text-center text-2xl font-semibold tracking-tight text-teal-950 sm:text-3xl">How SingSong-E works</h2>
            <p className="mx-auto mb-6 max-w-2xl text-balance text-center text-sm leading-6 text-slate-600 sm:text-base">Write, Edit, Export: follow one song from an idea to a download.</p>
          </Reveal>
          <Reveal className="w-full">
            <StudioWorkflow />
          </Reveal>
        </section>

        <Link href="/about" className="ai-card glow-card group flex items-center gap-3 rounded-full border border-teal-200 bg-white py-2.5 pl-6 pr-2.5 text-base text-teal-950 shadow-sm">
          <span><span className="text-slate-600">Want to know more?</span> <span className="font-semibold">Full deep dive</span></span>
          <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-teal-600 text-white transition-transform group-hover:translate-x-0.5">
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10h12m-5-5 5 5-5 5" /></svg>
          </span>
        </Link>

        <Reveal effect="pop" className="w-full">
          <FaqSection id="home-faq" title="Frequently asked questions" items={HOME_FAQ} />
        </Reveal>

        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }} />

        <SiteFooter showHome={false} />
      </main>
    </AiSurface>
  );
}

function normalizeNextTarget(value: string | undefined) {
  const trimmed = String(value || "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return STUDIO_HREF;
  return trimmed;
}