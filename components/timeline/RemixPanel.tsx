"use client";

import { useEffect, useRef, useState } from "react";
import type { Closeness, RemixKind } from "@/lib/timeline/remix-shared";

const EXAMPLES = ["1980s synthwave with gated drums", "Lo-fi hip hop, dusty and mellow", "Acoustic folk with fingerpicked guitar", "Big-room house with a huge drop", "Jazz trio with brushed drums", "Orchestral and cinematic"];

export type RemixChoice = { kind: RemixKind; closeness: Closeness; style: string; vocals: boolean };

type Props = {
  clipName: string;
  clipSeconds: number;
  /** Longest clip a remix takes, in seconds. */
  maxSeconds: number;
  /** Whether the project has lyrics the remix could sing. */
  hasLyrics: boolean;
  onRemix: (choice: RemixChoice, onStep: (text: string) => void) => Promise<{ seconds: number }>;
  onCancel: () => void;
  onClose: () => void;
};

/** "Remix": the selected audio clip, remade in a new style by the AI music model. */
export default function RemixPanel({ clipName, clipSeconds, maxSeconds, hasLyrics, onRemix, onCancel, onClose }: Props) {
  const [kind, setKind] = useState<RemixKind>("remix");
  const [closeness, setCloseness] = useState<Closeness>("balanced");
  const [style, setStyle] = useState("");
  const [vocals, setVocals] = useState(false);
  const [rights, setRights] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<number | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    inputRef.current?.focus({ preventScroll: true });
  }, []);
  const tooLong = clipSeconds > maxSeconds + 1;
  const tooShort = clipSeconds < 10;

  const go = async () => {
    if (style.trim().length < 3) {
      setError("Say what it should sound like first.");
      inputRef.current?.focus();
      return;
    }
    if (!rights) {
      setError("Tick the box to confirm you may use this audio.");
      return;
    }
    setError("");
    setDone(null);
    setStep("Starting");
    try {
      setDone((await onRemix({ kind, closeness, style: style.trim(), vocals: hasLyrics && vocals }, setStep)).seconds);
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === "AbortError")) setError(failure instanceof Error ? failure.message : "The remix couldn't be made.");
    } finally {
      setStep(null);
    }
  };

  const busy = step !== null;
  return (
    <section ref={sectionRef} className="border-t border-white/10 bg-teal-300/[0.06] px-3 py-3 sm:px-4" aria-label="Remix">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-semibold text-white">Remix: {clipName}</h2>
        <span className="text-xs text-slate-400">The AI music model remakes the selected clip in the style you describe. The result goes on its own track.</span>
        <button type="button" onClick={onClose} disabled={busy} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10 disabled:opacity-40">
          Close
        </button>
      </div>

      <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-200" disabled={busy}>
        <legend className="sr-only">Kind of remix</legend>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="remix-kind" checked={kind === "remix"} onChange={() => setKind("remix")} /> Remix it: keep the melody and structure, change the sound
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="remix-kind" checked={kind === "sound"} onChange={() => setKind("sound")} /> Borrow its sound: new music with this clip&apos;s sound and feel
        </label>
      </fieldset>

      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void go();
        }}
      >
        <label htmlFor="remix-style" className="sr-only">
          What should it sound like?
        </label>
        <input
          id="remix-style"
          ref={inputRef}
          value={style}
          onChange={(event) => setStyle(event.target.value)}
          disabled={busy}
          maxLength={300}
          placeholder="What should it sound like? For example: 1980s synthwave with gated drums"
          className="min-w-[16rem] flex-1 rounded-full border border-white/15 bg-slate-950/60 px-4 py-2 text-sm text-white placeholder:text-slate-500 focus:border-teal-300/60 focus:outline-none"
        />
        <button type="submit" disabled={busy || tooLong || tooShort} className="rounded-full bg-teal-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-40">
          {kind === "remix" ? "Remix it" : "Make it"}
        </button>
        {busy ? (
          <button type="button" onClick={onCancel} className="rounded-full border border-white/15 bg-white/5 px-3 py-2 text-sm text-white hover:bg-white/10">
            Cancel
          </button>
        ) : null}
      </form>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((example) => (
          <button key={example} type="button" disabled={busy} onClick={() => setStyle(example)} className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10 disabled:opacity-40">
            {example}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-200">
        {kind === "remix" ? (
          <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1" disabled={busy}>
            <legend className="mr-2 text-slate-400 float-left">How close to the original:</legend>
            {(
              [
                ["close", "Close"],
                ["balanced", "Balanced"],
                ["loose", "Loose"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" name="remix-closeness" checked={closeness === value} onChange={() => setCloseness(value)} /> {label}
              </label>
            ))}
          </fieldset>
        ) : null}
        {hasLyrics ? (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={vocals} onChange={(event) => setVocals(event.target.checked)} disabled={busy} /> Sing my song&apos;s lyrics on it
          </label>
        ) : null}
      </div>

      <label className="mt-3 flex items-start gap-2 text-xs text-slate-300">
        <input type="checkbox" className="mt-0.5" checked={rights} onChange={(event) => setRights(event.target.checked)} disabled={busy} />
        <span>I own this audio or have permission to remix it. Remixes of other people&apos;s songs are for personal listening unless you have the rights to release them.</span>
      </label>

      {tooLong ? <p className="mt-2 text-sm text-amber-200">This clip is {Math.round(clipSeconds)} seconds long. A remix takes up to {maxSeconds / 60} minutes: cut the clip shorter first.</p> : null}
      {tooShort ? <p className="mt-2 text-sm text-amber-200">This clip is too short to remix. Use one at least 10 seconds long.</p> : null}
      {step ? (
        <p className="mt-2 text-sm text-teal-100" role="status">
          {step}
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-red-200" role="alert">
          {error}
        </p>
      ) : null}
      {done !== null ? (
        <p className="mt-2 text-sm text-teal-100" role="status">
          The remix is on its own track ({Math.round(done)} seconds). The original track is muted so you hear the remix: unmute it any time, or press Undo.
        </p>
      ) : null}
    </section>
  );
}
