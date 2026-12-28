"use client";

import { useEffect, useRef, useState } from "react";

type Props = { lyrics: string; onChange: (text: string) => void; onClose: () => void };

/** The song's lyrics, editable. Saved with the project when the box loses focus. */
export default function LyricsPanel({ lyrics, onChange, onClose }: Props) {
  const [text, setText] = useState(lyrics);
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => setText(lyrics), [lyrics]);
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);
  return (
    <section ref={sectionRef} className="border-t border-white/10 px-3 py-3 sm:px-4" aria-label="Lyrics">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-semibold text-white">Lyrics</h2>
        <span className="text-xs text-slate-400">The Vocal melody track plays the tune to sing them to. Edit them freely.</span>
        <button type="button" onClick={() => void navigator.clipboard?.writeText(text)} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Copy
        </button>
        <button type="button" onClick={onClose} className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Close
        </button>
      </div>
      <label className="sr-only" htmlFor="lyrics-text">
        Lyrics
      </label>
      <textarea
        id="lyrics-text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text !== lyrics) onChange(text);
        }}
        onKeyDown={(event) => event.stopPropagation()}
        rows={12}
        maxLength={10000}
        className="mt-2 w-full resize-y rounded-lg border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm leading-relaxed text-white"
      />
    </section>
  );
}
