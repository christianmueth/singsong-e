"use client";

import { useEffect, useRef, useState } from "react";
import HomeClerkAuthControls from "@/components/HomeClerkAuthControls";
import { SKETCH_BARS } from "@/lib/timeline/generate";
import { getInstrument, isDrumKit, sampleSetOf } from "@/lib/timeline/instruments";
import { loadSampleSet } from "@/lib/timeline/samples";
import { renderMidi, SYNTH_RATE } from "@/lib/timeline/synth";
import { parseTrySketch, saveTrySketch, type TrySketch as Sketch } from "@/lib/timeline/try-sketch";

const TIMELINE_HREF = "/app/workspace/timeline";
const EXAMPLES = ["Rainy late-night lo-fi", "Sunny reggae groove", "Driving 80s synthwave", "Warm acoustic folk", "Dark trap beat with 808s", "Upbeat funk with slap bass"];
const ROLE_NAMES = { drums: "Drums", bass: "Bass", chords: "Chords", melody: "Melody" } as const;
const ROLE_COLORS = { drums: "#0d9488", bass: "#7c3aed", chords: "#ca8a04", melody: "#0284c7" } as const;

/** A small picture of a part's notes across the sketch's bars. */
function NotesPicture({ part }: { part: Sketch["parts"][number] }) {
  const beats = SKETCH_BARS * 4;
  const pitches = part.notes.map((note) => note.pitch);
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const span = Math.max(12, high - low + 1);
  return (
    <svg viewBox={`0 0 ${beats * 8} 40`} preserveAspectRatio="none" className="h-10 w-full rounded-lg bg-slate-50" aria-hidden="true">
      {Array.from({ length: SKETCH_BARS - 1 }, (_, bar) => (
        <line key={bar} x1={(bar + 1) * 32} x2={(bar + 1) * 32} y1={0} y2={40} stroke="#e2e8f0" strokeWidth={0.5} />
      ))}
      {part.notes.map((note, index) => (
        <rect key={index} x={note.start * 8} y={36 - ((note.pitch - low + 0.5) / span) * 32 - 1.5} width={Math.max(1.5, note.length * 8 - 0.6)} height={3} rx={1} fill={ROLE_COLORS[part.role]} />
      ))}
    </svg>
  );
}

/** Renders the sketch with the studio's own instruments, mixed to one buffer. */
async function renderSketch(sketch: Sketch, ctx: AudioContext) {
  await Promise.all(sketch.parts.map((part) => sampleSetOf(part.instrument)).filter((set): set is string => Boolean(set)).map(loadSampleSet));
  const seconds = (SKETCH_BARS * 4 * 60) / sketch.plan.tempo;
  const length = Math.ceil(seconds * SYNTH_RATE);
  const mix = new Float32Array(length);
  for (const part of sketch.parts) {
    const data = renderMidi({ instrument: part.instrument, notes: part.notes }, sketch.plan.tempo, seconds);
    for (let i = 0; i < length; i += 1) mix[i] += data[i] * 0.8;
  }
  for (let i = 0; i < length; i += 1) if (mix[i] > 0.9 || mix[i] < -0.9) mix[i] = Math.tanh(mix[i]);
  const buffer = ctx.createBuffer(1, length, SYNTH_RATE);
  buffer.copyToChannel(mix, 0);
  return buffer;
}

export default function TrySketch() {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [busy]);

  useEffect(() => () => {
    sourceRef.current?.stop();
    void ctxRef.current?.close();
  }, []);

  const stop = () => {
    sourceRef.current?.stop();
    sourceRef.current = null;
    setPlaying(false);
  };

  const play = async (target = sketch) => {
    if (!target) return;
    stop();
    const ctx = ctxRef.current ?? new AudioContext();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();
    if (!bufferRef.current) bufferRef.current = await renderSketch(target, ctx);
    const source = ctx.createBufferSource();
    source.buffer = bufferRef.current;
    source.loop = true;
    source.connect(ctx.destination);
    source.start();
    sourceRef.current = source;
    setPlaying(true);
  };

  const make = async (text: string) => {
    const words = text.trim();
    if (!words || busy) return;
    stop();
    setPrompt(words);
    setBusy(true);
    setElapsed(0);
    setError("");
    // Create the audio context during the click, so playback is allowed when the sketch arrives.
    if (!ctxRef.current) ctxRef.current = new AudioContext();
    try {
      const response = await fetch("/api/try/sketch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: words }) });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; sketch?: unknown; left?: number } | null;
      const result = data?.ok ? parseTrySketch(data.sketch) : null;
      if (!result) throw new Error(data?.error || "Something went wrong. Try again in a moment.");
      setSketch(result);
      setLeft(typeof data?.left === "number" ? data.left : null);
      bufferRef.current = null;
      saveTrySketch(result);
      await play(result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full flex-col gap-6">
      <form
        className="ai-card rounded-[1.75rem] border border-teal-100 bg-white p-5 shadow-sm sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void make(prompt);
        }}
      >
        <label htmlFor="try-prompt" className="text-sm font-medium text-slate-900">
          Describe a song in a few words
        </label>
        <div className="mt-2 flex flex-col gap-3 sm:flex-row">
          <input
            id="try-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            maxLength={300}
            placeholder="For example: rainy late-night lo-fi"
            className="min-w-0 flex-1 rounded-full border border-slate-300 px-4 py-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
          />
          <button type="submit" disabled={busy || !prompt.trim()} className="rounded-full bg-teal-600 px-6 py-3 text-sm font-medium text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "Writing…" : sketch ? "Make another" : "Make a sketch"}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" disabled={busy} onClick={() => void make(example)} className="rounded-full border border-teal-100 bg-teal-50/60 px-3 py-1.5 text-xs text-teal-900 hover:bg-teal-100 disabled:opacity-50">
              {example}
            </button>
          ))}
        </div>
        <p role="status" className="mt-3 min-h-5 text-sm text-slate-600">
          {busy ? `The AI is writing drums, bass, chords and a melody… ${elapsed} s (usually about 20)` : error ? <span className="text-red-700">{error}</span> : left !== null ? `${left} free ${left === 1 ? "sketch" : "sketches"} left today without an account.` : "Free, no account needed. You get 8 bars with drums, bass, chords and a melody."}
        </p>
      </form>

      {sketch && (
        <section aria-label="Your sketch" className="ai-card rounded-[1.75rem] border border-teal-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-slate-950">{sketch.plan.title}</h2>
              <p className="mt-1 text-sm text-slate-600">
                {sketch.plan.key} · {sketch.plan.tempo} BPM · {sketch.plan.chords.join(" ")}
              </p>
            </div>
            <button type="button" onClick={() => (playing ? stop() : void play())} className="rounded-full border border-teal-200 bg-white px-5 py-2.5 text-sm font-medium text-teal-900 hover:bg-teal-50">
              {playing ? "■ Stop" : "▶ Play"}
            </button>
          </div>
          {sketch.plan.feel && <p className="mt-3 text-sm leading-6 text-slate-700">{sketch.plan.feel}</p>}
          <ul className="mt-4 flex flex-col gap-3">
            {sketch.parts.map((part) => (
              <li key={part.role} className="grid grid-cols-[7.5rem_1fr] items-center gap-3 text-sm sm:grid-cols-[10rem_1fr]">
                <span>
                  <span className="font-medium text-slate-900">{ROLE_NAMES[part.role]}</span>
                  <span className="block truncate text-xs text-slate-500">{getInstrument(part.instrument).label}{isDrumKit(part.instrument) ? "" : ` · ${part.notes.length} notes`}</span>
                </span>
                <NotesPicture part={part} />
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-col items-center gap-3 rounded-2xl bg-teal-50/70 p-5 text-center">
            <p className="max-w-xl text-sm leading-6 text-slate-700">
              Like it? Open it in the studio to grow it into a full song with a chorus and bridge, add lyrics and a vocal melody, change any part, record over it and export a WAV.
            </p>
            {/* The sketch is already saved in this browser; signing up opens it in the timeline. */}
            <div className="flex flex-wrap justify-center gap-3" onClickCapture={() => saveTrySketch(sketch)}>
              <HomeClerkAuthControls nextTarget={TIMELINE_HREF} startLabel="Sign up free to open it" openHref={TIMELINE_HREF} openLabel="Open it in the studio" />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
