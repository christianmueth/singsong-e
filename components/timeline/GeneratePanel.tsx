"use client";

import { useEffect, useRef, useState } from "react";
import type { CustomInstrument } from "@/lib/timeline/custom-instruments";
import { instrumentLabel } from "@/lib/timeline/midi";
import InstrumentSelect from "./InstrumentSelect";
import type { InstrumentId, Note } from "@/lib/timeline/model";
import { AUTO, MAX_BARS } from "@/lib/timeline/generate";

export type GenerateForm = { prompt: string; instrument: InstrumentId; startBar: number; bars: number; key: string; chords: string };
export type PartVersion = { instrument: InstrumentId; notes: Note[]; summary: string; label: string };
/** The key and chords a part was written over, and where they came from. */
export type Harmony = { key: string; chords: string[]; source: "typed" | "heard" | "none" };
export type Change = "simpler" | "busier" | "darker" | "swing" | "lastTwo";

const EXAMPLES: { label: string; prompt: string; instrument: InstrumentId }[] = [
  { label: "Bassline", prompt: "A groovy bassline that locks to the kick and outlines the chords", instrument: "bass" },
  { label: "Drum beat", prompt: "A punchy pop drum beat with a small fill at the end", instrument: "drums" },
  { label: "Piano chords", prompt: "Warm, spread piano chords with a gentle rhythm", instrument: "piano" },
  { label: "Guitar strum", prompt: "A strummed acoustic guitar rhythm part playing full chords", instrument: "steelguitar" },
  { label: "Strings", prompt: "Lush, sustained string chords that swell into each bar", instrument: "strings" },
  { label: "808 beat", prompt: "A trap beat with rolling hi-hats, a boomy kick and a snappy clap", instrument: "drums808" },
  { label: "Hook", prompt: "A catchy, memorable synth hook that leaves space", instrument: "lead" },
];

const CHANGES: { id: Change; label: string }[] = [
  { id: "simpler", label: "Simpler" },
  { id: "busier", label: "Busier" },
  { id: "darker", label: "Darker" },
  { id: "swing", label: "More swing" },
  { id: "lastTwo", label: "New last 2 bars" },
];

type Props = {
  initial: GenerateForm;
  /** The next part to add, from what the song already has. */
  suggestion: { text: string; prompt: string } | null;
  /** Listens to the audio in those bars and suggests a key and chords. */
  onDetect: (startBar: number, bars: number) => Promise<{ key: string; chords: string[] }>;
  /** Writes three versions and puts the first in the song. */
  onGenerate: (form: GenerateForm) => Promise<{ versions: PartVersion[]; harmony: Harmony }>;
  /** Puts a version in the song in place of the one there. */
  onChoose: (version: PartVersion) => void;
  /** Makes a changed copy of a version. */
  onRevise: (form: GenerateForm, harmony: Harmony, base: PartVersion, change: Change) => Promise<PartVersion>;
  /** Plays the song from the start of the part. */
  onPlay: (startBar: number) => void;
  onClose: () => void;
  /** The project's own instruments, and a way to find or design one from a description. */
  customs: readonly CustomInstrument[];
  onDescribe: (description: string) => Promise<string>;
};

/** "Generate a part": describe it in a sentence; the rest is worked out from the song. */
export default function GeneratePanel({ initial, suggestion, onDetect, onGenerate, onChoose, onRevise, onPlay, onClose, customs, onDescribe }: Props) {
  const [form, setForm] = useState<GenerateForm>(initial);
  const [busy, setBusy] = useState<"detect" | "generate" | Change | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [versions, setVersions] = useState<PartVersion[]>([]);
  const [selected, setSelected] = useState(0);
  const [harmony, setHarmony] = useState<Harmony | null>(null);
  const [partForm, setPartForm] = useState<GenerateForm | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  // The panel opens below the tracks, often off-screen: bring it into view.
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    promptRef.current?.focus({ preventScroll: true });
  }, []);
  const set = <K extends keyof GenerateForm>(key: K, value: GenerateForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const fail = (error: unknown, fallback: string) => setMessage({ tone: "error", text: error instanceof Error ? error.message : fallback });

  const detect = async () => {
    setBusy("detect");
    setMessage(null);
    try {
      const found = await onDetect(form.startBar, form.bars);
      setForm((current) => ({ ...current, key: found.key, chords: found.chords.join(" ") }));
      setMessage({ tone: "ok", text: "Key and chords filled in from the audio. They're estimates: correct them if they sound wrong." });
    } catch (error) {
      fail(error, "The audio couldn't be analysed.");
    } finally {
      setBusy(null);
    }
  };

  const generate = async (input: GenerateForm) => {
    if (!input.prompt.trim()) {
      setMessage({ tone: "error", text: "Describe the part you want first." });
      promptRef.current?.focus();
      return;
    }
    setBusy("generate");
    setMessage(null);
    try {
      const result = await onGenerate(input);
      setVersions(result.versions);
      setSelected(0);
      setHarmony(result.harmony);
      setPartForm(input);
      setMessage({ tone: "ok", text: result.versions[0].summary || "Done. The new part is in your song." });
    } catch (error) {
      fail(error, "The part couldn't be generated.");
    } finally {
      setBusy(null);
    }
  };

  const choose = (index: number) => {
    setSelected(index);
    onChoose(versions[index]);
    setMessage({ tone: "ok", text: versions[index].summary || `${versions[index].label} is in your song.` });
  };

  const revise = async (change: Change) => {
    if (!partForm || !harmony || !versions[selected]) return;
    setBusy(change);
    setMessage(null);
    try {
      const version = await onRevise(partForm, harmony, versions[selected], change);
      const next = [...versions, version].slice(-8);
      setVersions(next);
      setSelected(next.length - 1);
      onChoose(version);
      setMessage({ tone: "ok", text: version.summary || `${version.label} is in your song.` });
    } catch (error) {
      fail(error, "The part couldn't be changed.");
    } finally {
      setBusy(null);
    }
  };

  const harmonyText = harmony
    ? harmony.source === "none"
      ? "There was nothing to listen to, so the AI chose the key and chords."
      : `Written over ${harmony.key || "the song"}${harmony.chords.length ? `, chords ${harmony.chords.join(" ")}` : ""}${harmony.source === "heard" ? " (heard in your song)" : ""}.`
    : "";
  const field = "rounded-lg border border-white/15 bg-black/40 px-2 py-1.5 text-sm text-white placeholder:text-slate-500";
  const chip = "rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40";
  return (
    <section ref={sectionRef} className="border-t border-white/10 bg-teal-300/[0.04] px-3 py-3 sm:px-4" aria-label="Generate a part">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-semibold text-white">Generate a part</h2>
        <span className="text-xs text-slate-400">Describe it in a few words. The AI writes notes you can edit, and your audio is never uploaded.</span>
        <button type="button" onClick={onClose} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Close
        </button>
      </div>

      {suggestion && versions.length === 0 ? (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => {
            const next = { ...form, prompt: suggestion.prompt, instrument: AUTO };
            setForm(next);
            void generate(next);
          }}
          className="mt-2 rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1 text-sm text-teal-50 hover:bg-teal-300/20 disabled:opacity-40"
        >
          {suggestion.text}
        </button>
      ) : null}

      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-start"
        onSubmit={(event) => {
          event.preventDefault();
          void generate(form);
        }}
      >
        <label className="sr-only" htmlFor="generate-prompt">
          What should it play?
        </label>
        <textarea
          id="generate-prompt"
          ref={promptRef}
          value={form.prompt}
          onChange={(event) => set("prompt", event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void generate(form);
            }
          }}
          maxLength={500}
          rows={2}
          placeholder="What should it play? For example: a laid-back funk bassline"
          className={`${field} min-w-0 flex-1 resize-y`}
        />
        <button type="submit" disabled={busy !== null} className="rounded-full bg-teal-300 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-50">
          {busy === "generate" ? "Writing 3 versions…" : "Generate"}
        </button>
      </form>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((example) => (
          <button key={example.label} type="button" onClick={() => setForm((current) => ({ ...current, prompt: example.prompt, instrument: example.instrument }))} className={chip}>
            {example.label}
          </button>
        ))}
      </div>

      <details className="mt-2 text-sm text-slate-300">
        <summary className="cursor-pointer select-none text-xs text-slate-400 hover:text-slate-200">
          More options: {form.instrument === AUTO ? "AI picks the instrument" : instrumentLabel(form.instrument)}, bars {form.startBar}-{form.startBar + form.bars - 1}
          {form.key ? `, ${form.key}` : ""}
        </summary>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1 text-xs text-slate-300">
            <label htmlFor="generate-instrument">Instrument</label>
            <div className="flex flex-wrap items-center gap-1.5">
              <InstrumentSelect id="generate-instrument" allowAuto tone="panel" value={form.instrument} customs={customs} onDescribe={onDescribe} onChange={(id) => set("instrument", id as InstrumentId)} className={field} />
            </div>
          </div>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            From bar
            <input type="number" min={1} max={999} value={form.startBar} onChange={(event) => set("startBar", Math.max(1, Math.round(Number(event.target.value) || 1)))} className={`${field} w-20`} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Bars
            <input type="number" min={1} max={MAX_BARS} value={form.bars} onChange={(event) => set("bars", Math.min(MAX_BARS, Math.max(1, Math.round(Number(event.target.value) || 1))))} className={`${field} w-16`} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Key
            <input value={form.key} onChange={(event) => set("key", event.target.value)} maxLength={40} placeholder="Heard from the song" className={`${field} w-36`} />
          </label>
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-slate-300">
            Chords, one per bar
            <input value={form.chords} onChange={(event) => set("chords", event.target.value)} placeholder="Heard from the song, e.g. Am F C G" className={field} />
          </label>
          <button type="button" onClick={() => void detect()} disabled={busy !== null} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-40">
            {busy === "detect" ? "Listening…" : "Detect from the audio"}
          </button>
        </div>
      </details>

      {versions.length ? (
        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Versions">
            {versions.map((version, index) => (
              <button
                key={index}
                type="button"
                role="radio"
                aria-checked={index === selected}
                disabled={busy !== null}
                onClick={() => choose(index)}
                title={version.summary}
                className={`rounded-full border px-3 py-1 text-xs disabled:opacity-60 ${index === selected ? "border-teal-300 bg-teal-300/20 text-teal-50" : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"}`}
              >
                {version.label} · {instrumentLabel(version.instrument)}
              </button>
            ))}
            <button type="button" onClick={() => onPlay(partForm?.startBar ?? form.startBar)} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-white hover:bg-white/10">
              ▶ Play from bar {partForm?.startBar ?? form.startBar}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-400">Change it:</span>
            {CHANGES.map((change) => (
              <button key={change.id} type="button" disabled={busy !== null || (change.id === "lastTwo" && (partForm?.bars ?? 0) < 3)} onClick={() => void revise(change.id)} className={chip}>
                {busy === change.id ? "Working…" : change.label}
              </button>
            ))}
          </div>
          {harmonyText ? <p className="mt-2 text-xs text-slate-400">{harmonyText}</p> : null}
        </div>
      ) : null}

      {message ? (
        <p role="status" className={`mt-2 text-sm ${message.tone === "error" ? "text-red-300" : "text-teal-100"}`}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
