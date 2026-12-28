import type { Metadata } from "next";
import Link from "next/link";
import AiSurface from "@/components/AiSurface";
import FaqSection, { type FaqItem } from "@/components/FaqSection";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import Reveal from "@/components/Reveal";
import Equalizer from "@/components/Equalizer";
import HeroRobot from "@/components/HeroRobot";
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

const STUDIO_TOOLS = [
  {
    title: "Start a song with AI",
    icon: "M12 3v12m0 0a3 3 0 1 1-3-3m3 3V7l6-2v8m0 0a3 3 0 1 1-3-3",
    text: "Describe it in a few words and the AI writes drums, bass, chords and a melody that play together, then grows them into a full song with verses, choruses and a bridge, with lyrics and a vocal melody if you want them.",
  },
  {
    title: "A multitrack timeline",
    icon: "M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4",
    text: "Up to 16 tracks of audio and notes. Record, import, cut, loop and mix, write parts for 71 instruments (13 of them real recordings), add warm or spacious sound, and export a WAV.",
  },
  {
    title: "Stems and notes from your audio",
    icon: "M4 7h10M4 12h16M4 17h7M17 4v6M14 14v6",
    text: "Split a song into vocals, drums and bass, turn humming or a vocal into notes, and match the tempo of what you import. It runs on your computer, so your music isn't uploaded.",
  },
];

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
    question: "Can the AI write music, not just lyrics?",
    answer: "Yes. In the studio timeline, Start a song writes drums, bass, chords and a melody from a few words, and Generate a part adds one part that fits the key, chords and tempo of what you already have. Everything it writes is notes you can change. You can try a sketch without an account at singsong-e.com/try.",
  },
  {
    question: "Can I split a song into stems?",
    answer: "Yes. Select a clip in the timeline and press Split into stems to pull out the vocals, drums and bass onto their own tracks. The AI model runs in your browser, so your music stays on your computer.",
  },
  {
    question: "Can I edit my own recordings?",
    answer: "Yes. Import a track, trim the section you want, add fades, set the gain and playback speed, and mute or solo layers, then download a rendered WAV.",
  },
  {
    question: "What can I download?",
    answer: "A rendered WAV of your edited audio, the lyrics, and a project brief with the arrangement and production notes.",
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
        <section className="stage mx-auto grid w-full max-w-5xl items-center gap-6 overflow-hidden rounded-[2rem] px-6 py-10 text-center text-white shadow-[0_30px_80px_rgba(3,19,10,0.35)] sm:px-12 sm:py-14 md:grid-cols-[1.15fr_0.85fr] md:text-left">
          <div className="order-2 space-y-5 md:order-1">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-teal-200">
              <Equalizer height="h-3" /> AI music studio
            </p>
            <h1 className="text-4xl font-semibold leading-[1.08] text-white sm:text-6xl">Turn an idea into a song you can <span className="ai-mark">hear</span>.</h1>
            <p className="max-w-xl text-base leading-7 text-teal-50/90 sm:text-lg">Describe a song. SingSong-E writes the music and the lyrics, plays it back on real instruments, and lets you record, edit, mix and export it, all on one screen.</p>
            <div className="flex flex-wrap items-center justify-center gap-3 md:justify-start">
              <HomeClerkAuthControls nextTarget={nextTarget} tone="dark" />
            </div>
            <p className="text-sm text-teal-50/80">
              Or <Link href="/try" className="font-medium text-teal-200 underline underline-offset-4 hover:text-white">hear a song sketch first</Link>, no account needed.
            </p>
          </div>
          <div className="relative order-1 flex justify-center md:order-2">
            <HeroRobot />
          </div>
        </section>

        <section aria-labelledby="studio-tools" className="w-full max-w-5xl">
          <h2 id="studio-tools" className="mb-5 text-center text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">A full studio, with AI that writes music</h2>
          <ul className="grid gap-4 md:grid-cols-3">
            {STUDIO_TOOLS.map((tool) => (
              <li key={tool.title} className="ai-card glow-card rounded-[1.75rem] border border-teal-100 bg-white p-6 shadow-sm">
                <span aria-hidden="true" className="glow-card-icon flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d={tool.icon} /></svg>
                </span>
                <h3 className="mt-4 text-lg font-semibold text-slate-950">{tool.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-slate-600">{tool.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how-it-works" className="w-full">
          <Reveal>
            <h2 id="how-it-works" className="mb-2 text-center text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">From idea to track in six steps</h2>
            <p className="mx-auto mb-6 max-w-2xl text-balance text-center text-sm leading-6 text-slate-600 sm:text-base">Write it, edit it, export it: here is how one song goes from a few words to a WAV.</p>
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