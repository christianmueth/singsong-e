"use client";

import { useEffect, useRef, useState } from "react";
import { INSTRUMENT_GROUPS } from "@/lib/timeline/midi";
import type { InstrumentId } from "@/lib/timeline/model";
import { MAX_BARS } from "@/lib/timeline/generate";

export type GenerateForm = { prompt: string; instrument: InstrumentId; startBar: number; bars: number; key: string; chords: string };

const EXAMPLES: { label: string; prompt: string; instrument: InstrumentId }[] = [
  { label: "Bassline", prompt: "A groovy bassline that locks to the kick and outlines the chords", instrument: "bass" },
  { label: "Drum beat", prompt: "A punchy pop drum beat with a small fill at the end", instrument: "drums" },
  { label: "Piano chords", prompt: "Warm, spread piano chords with a gentle rhythm", instrument: "piano" },
  { label: "Guitar strum", prompt: "A strummed acoustic guitar rhythm part playing full chords", instrument: "steelguitar" },
  { label: "Strings", prompt: "Lush, sustained string chords that swell into each bar", instrument: "strings" },
  { label: "808 beat", prompt: "A trap beat with rolling hi-hats, a boomy kick and a snappy clap", instrument: "drums808" },
  { label: "Funky bass", prompt: "A syncopated slap-style funk bassline with octave jumps", instrument: "fingerbass" },
  { label: "Hook", prompt: "A catchy, memorable synth hook that leaves space", instrument: "lead" },
  { label: "Pad", prompt: "Slow, sustained pad chords that glue the song together", instrument: "pad" },
];

type Props = {
  initial: GenerateForm;
  /** Listens to the audio in those bars and suggests a key and chords. */
  onDetect: (startBar: number, bars: number) => Promise<{ key: string; chords: string[] }>;
  /** Generates; `replace` swaps the notes of the last generated clip instead of adding a new one. */
  onGenerate: (form: GenerateForm, replace: boolean) => Promise<string>;
  canReplace: boolean;
  onClose: () => void;
};

/** The "Generate a part" panel: describe a part, give the key and chords, get editable notes. */
export default function GeneratePanel({ initial, onDetect, onGenerate, canReplace, onClose }: Props) {
  const [form, setForm] = useState<GenerateForm>(initial);
  const [busy, setBusy] = useState<"detect" | "generate" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // The panel opens below the tracks, often off-screen: bring it into view.
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);
  const set = <K extends keyof GenerateForm>(key: K, value: GenerateForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  const detect = async () => {
    setBusy("detect");
    setMessage(null);
    try {
      const found = await onDetect(form.startBar, form.bars);
      setForm((current) => ({ ...current, key: found.key, chords: found.chords.join(" ") }));
      setMessage({ tone: "ok", text: "Key and chords filled in from the audio. They're estimates: correct them if they sound wrong." });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "The audio couldn't be analysed." });
    } finally {
      setBusy(null);
    }
  };

  const generate = async (replace: boolean) => {
    if (!form.prompt.trim()) {
      setMessage({ tone: "error", text: "Describe the part you want first." });
      return;
    }
    setBusy("generate");
    setMessage(null);
    try {
      const summary = await onGenerate(form, replace);
      setMessage({ tone: "ok", text: summary || "Done. The new part is open below: edit any note you like." });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "The part couldn't be generated." });
    } finally {
      setBusy(null);
    }
  };

  const field = "rounded-lg border border-white/15 bg-black/40 px-2 py-1.5 text-sm text-white placeholder:text-slate-500";
  return (
    <section ref={sectionRef} className="border-t border-white/10 bg-teal-300/[0.04] px-3 py-3 sm:px-4" aria-label="Generate a part">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-semibold text-white">Generate a part</h2>
        <span className="text-xs text-slate-400">The AI writes notes, so everything it makes stays editable. Your audio is never uploaded.</span>
        <button type="button" onClick={onClose} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Close
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((example) => (
          <button
            key={example.label}
            type="button"
            onClick={() => setForm((current) => ({ ...current, prompt: example.prompt, instrument: example.instrument }))}
            className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10"
          >
            {example.label}
          </button>
        ))}
      </div>
      <div className="mt-2 grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          What should it play?
          <textarea
            value={form.prompt}
            onChange={(event) => set("prompt", event.target.value)}
            maxLength={500}
            rows={2}
            placeholder="For example: a laid-back funk bassline that answers the vocal"
            className={`${field} resize-y`}
          />
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Instrument
            <select value={form.instrument} onChange={(event) => set("instrument", event.target.value as InstrumentId)} className={field}>
              {INSTRUMENT_GROUPS.map((group) => (
                <optgroup key={group.category} label={group.category}>
                  {group.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            From bar
            <input type="number" min={1} max={999} value={form.startBar} onChange={(event) => set("startBar", Math.max(1, Math.round(Number(event.target.value) || 1)))} className={`${field} w-20`} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Bars
            <input type="number" min={1} max={MAX_BARS} value={form.bars} onChange={(event) => set("bars", Math.min(MAX_BARS, Math.max(1, Math.round(Number(event.target.value) || 1))))} className={`${field} w-16`} />
          </label>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          Key
          <input value={form.key} onChange={(event) => set("key", event.target.value)} maxLength={40} placeholder="e.g. A minor" className={`${field} w-32`} />
        </label>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-slate-300">
          Chords, one per bar
          <input value={form.chords} onChange={(event) => set("chords", event.target.value)} placeholder="e.g. Am F C G" className={field} />
        </label>
        <button type="button" onClick={() => void detect()} disabled={busy !== null} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-40">
          {busy === "detect" ? "Listening…" : "Detect from the audio"}
        </button>
        <div className="ml-auto flex flex-wrap gap-2">
          {canReplace ? (
            <button type="button" onClick={() => void generate(true)} disabled={busy !== null} className="rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1.5 text-sm text-teal-100 hover:bg-teal-300/20 disabled:opacity-40">
              Try another version
            </button>
          ) : null}
          <button type="button" onClick={() => void generate(false)} disabled={busy !== null} className="rounded-full bg-teal-300 px-4 py-1.5 text-sm font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-50">
            {busy === "generate" ? "Writing the part…" : "Generate"}
          </button>
        </div>
      </div>
      {message ? (
        <p role="status" className={`mt-2 text-sm ${message.tone === "error" ? "text-red-300" : "text-teal-100"}`}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
