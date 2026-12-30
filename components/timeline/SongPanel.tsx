"use client";

import { useEffect, useRef, useState } from "react";
import type { SongPlan } from "@/lib/timeline/generate";
import type { SketchInfo } from "@/lib/timeline/model";

export type SketchStep = "plan" | "drums" | "bass" | "chords" | "melody";
const STEPS: { id: SketchStep; label: string }[] = [
  { id: "plan", label: "Planning" },
  { id: "drums", label: "Drums" },
  { id: "bass", label: "Bass" },
  { id: "chords", label: "Chords" },
  { id: "melody", label: "Melody" },
];

const EXAMPLES = ["Rainy late-night lo-fi", "Upbeat synth-pop", "Acoustic campfire folk", "Dark trap beat", "Hopeful cinematic strings", "Funky disco groove"];

type Props = {
  /**
   * Writes the sketch, reporting each step; resolves with the plan and any parts that failed. With
   * `hold`, the sketch isn't shown: the full song is written from it next and appears in one go.
   */
  onStart: (prompt: string, onStep: (step: SketchStep) => void, hold?: boolean) => Promise<{ plan: SongPlan; skipped: string[] }>;
  /** The project's current sketch, if any (also after a reload). */
  sketch?: SketchInfo;
  /** Grows the sketch into a full song, instrumental or with lyrics and a vocal melody. */
  onFullSong: (vocals: boolean, onStep: (text: string) => void) => Promise<{ bars: number; skipped: string[]; lyrics: string }>;
  /** Sends the full song to the open-source music model for finished audio; absent when the server has no model set up. */
  onProduce?: (onStep: (text: string) => void) => Promise<{ seconds: number }>;
  onPlay: () => void;
  onClose: () => void;
};

/** "Start a song": one sentence in, an editable 8-bar sketch with drums, bass, chords and melody out. */
export default function SongPanel({ onStart, sketch, onFullSong, onProduce, onPlay, onClose }: Props) {
  const [prompt, setPrompt] = useState("");
  const [step, setStep] = useState<SketchStep | null>(null);
  const [result, setResult] = useState<{ plan: SongPlan; skipped: string[] } | null>(null);
  const [error, setError] = useState("");
  const [vocals, setVocals] = useState(false);
  const [length, setLength] = useState<"sketch" | "full">("sketch");
  const [songStep, setSongStep] = useState<string | null>(null);
  const [songDone, setSongDone] = useState<{ bars: number; skipped: string[]; vocals: boolean } | null>(null);
  const [produceStep, setProduceStep] = useState<string | null>(null);
  const [produced, setProduced] = useState<number | null>(null);
  // "Full song" chosen up front: writing it is one job, with no sketch shown along the way.
  const [writingFull, setWritingFull] = useState(false);
  const busy = step !== null || songStep !== null || produceStep !== null;

  const produce = async () => {
    if (!onProduce) return;
    setError("");
    setProduced(null);
    setProduceStep("Starting");
    try {
      setProduced((await onProduce(setProduceStep)).seconds);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The song couldn't be produced.");
    } finally {
      setProduceStep(null);
    }
  };

  const fullSong = async () => {
    setError("");
    setSongDone(null);
    setSongStep("Starting");
    try {
      const done = await onFullSong(vocals, setSongStep);
      setSongDone({ bars: done.bars, skipped: done.skipped, vocals });
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The song couldn't be written.");
      return false;
    } finally {
      setSongStep(null);
    }
  };
  // With "Full song" chosen and the music model set up, the main button is "Produce it": it writes
  // the song (the plan, parts and lyrics the model follows) and then produces it, in one click.
  const oneClick = length === "full" && Boolean(onProduce);
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const start = async (text: string) => {
    if (!text.trim()) {
      setError("Describe the song in a few words first.");
      inputRef.current?.focus();
      return;
    }
    setError("");
    setResult(null);
    setSongDone(null);
    setProduced(null);
    setStep("plan");
    const full = length === "full";
    setWritingFull(full);
    let written = false;
    try {
      setResult(await onStart(text.trim(), setStep, full));
      written = true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : full ? "The song couldn't be written." : "The sketch couldn't be written.");
    } finally {
      setStep(null);
    }
    // "Full song" chosen up front: the sketch becomes the verse and the rest is written straight on.
    let done = false;
    if (written && full) done = await fullSong();
    setWritingFull(false);
    if (done && oneClick) await produce();
  };

  const stepIndex = step ? STEPS.findIndex((item) => item.id === step) : -1;
  return (
    <section ref={sectionRef} className="border-t border-white/10 bg-teal-300/[0.06] px-3 py-3 sm:px-4" aria-label="Start a song">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-semibold text-white">Start a song</h2>
        <span className="text-xs text-slate-400">Describe a song and the AI writes it: drums, bass, chords and melody, all editable. Name a style or an artist you like for a song in that style.</span>
        <button type="button" onClick={onClose} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Close
        </button>
      </div>
      <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-200" disabled={busy}>
        <legend className="sr-only">How much to write</legend>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="song-length" checked={length === "sketch"} onChange={() => setLength("sketch")} /> 8-bar sketch (quick)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="song-length" checked={length === "full"} onChange={() => setLength("full")} /> Full song (intro, verses, choruses, bridge, outro)
        </label>
        {length === "full" ? (
          <span className="flex flex-wrap gap-x-4 gap-y-1 border-l border-white/15 pl-4">
            <label className="flex items-center gap-1.5">
              <input type="radio" name="song-vocals-first" checked={!vocals} onChange={() => setVocals(false)} /> Pure music
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="song-vocals-first" checked={vocals} onChange={() => setVocals(true)} /> With lyrics and a vocal melody
            </label>
          </span>
        ) : null}
      </fieldset>
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void start(prompt);
        }}
      >
        <label className="sr-only" htmlFor="song-prompt">
          Describe the song
        </label>
        <input
          id="song-prompt"
          ref={inputRef}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          maxLength={300}
          placeholder="For example: rainy late-night lo-fi"
          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-slate-500"
        />
        <button type="submit" disabled={busy} className="rounded-full bg-teal-300 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-50">
          {step || songStep
            ? "Writing the song…"
            : produceStep
              ? `${produceStep}…`
              : oneClick
                ? result
                  ? "Produce another song"
                  : "Produce it"
                : length === "full"
                  ? result
                    ? "Write another song"
                    : "Write the song"
                  : result
                    ? "Try another sketch"
                    : "Write the sketch"}
        </button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            disabled={busy}
            onClick={() => {
              setPrompt(example);
              void start(example);
            }}
            className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
          >
            {example}
          </button>
        ))}
      </div>

      {step || writingFull ? (
        <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Progress">
          {STEPS.map((item, index) => {
            // While the rest of a full song is written, the first steps are all done.
            const current = step ? stepIndex : STEPS.length;
            return (
              <li key={item.id} aria-current={index === current ? "step" : undefined} className={index < current ? "text-teal-200" : index === current ? "font-semibold text-white" : "text-slate-500"}>
                {index < current ? "✓ " : index === current ? "… " : ""}
                {item.label}
              </li>
            );
          })}
          {writingFull ? (
            <li aria-current={step ? undefined : "step"} className={step ? "text-slate-500" : "font-semibold text-white"}>
              {step ? "" : "… "}
              {!step && songStep && songStep !== "Starting" ? songStep : vocals ? "Chorus, bridge, lyrics and vocal melody" : "Chorus, bridge and the rest of the song"}
            </li>
          ) : null}
        </ol>
      ) : null}

      {sketch && !step && !writingFull ? (
        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-slate-200" role="status">
          <p>
            <span className="font-semibold text-white">{sketch.plan.title}</span> · {sketch.plan.tempo} BPM · {sketch.plan.key}
            {sketch.plan.chords.length ? ` · ${sketch.plan.chords.join(" ")}` : ""}
            {sketch.full ? ` · full song${sketch.full === "vocals" ? " with lyrics" : ", instrumental"}` : ""}
          </p>
          {sketch.plan.feel ? <p className="mt-1 text-slate-400">{sketch.plan.feel}</p> : null}
          {result?.skipped.length ? <p className="mt-1 text-amber-200">The {result!.skipped.join(" and ")} part couldn&apos;t be written. Use Generate a part to add it.</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={onPlay} className="rounded-full bg-teal-300 px-4 py-1.5 text-sm font-semibold text-slate-950 hover:bg-teal-200">
              ▶ Play it
            </button>
            <span className="text-xs text-slate-400">
              {sketch.produced ? "The finished audio is on the \"Produced (AI)\" track. Undo brings back the written parts to edit." : `Double-click a part to edit its notes. Undo removes the whole ${sketch.full ? "song" : "sketch"}.`}
            </span>
          </div>
          <fieldset className={`mt-3 border-t border-white/10 pt-3 ${sketch.produced ? "hidden" : ""}`} disabled={busy}>
            <legend className="sr-only">Make it a full song</legend>
            <p className="text-sm text-white">
              {sketch.full ? "Full song: intro, verses, choruses, a bridge and an outro, with strings that come in as it builds." : "Make it a full song: intro, verses, choruses, a bridge and an outro that resolves to a final chord, with section lengths that suit the style, with strings that come in as it builds."}
            </p>
            <div className={`mt-1.5 flex-wrap gap-x-4 gap-y-1 text-sm ${length === "full" ? "hidden" : "flex"}`}>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="song-vocals" checked={!vocals} onChange={() => setVocals(false)} /> Pure music (no vocals or lyrics)
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="song-vocals" checked={vocals} onChange={() => setVocals(true)} /> With lyrics and a vocal melody to sing
              </label>
            </div>
            <button type="button" onClick={() => void fullSong()} className="mt-2 rounded-full border border-teal-300/50 bg-teal-300/15 px-4 py-1.5 text-sm font-medium text-teal-50 hover:bg-teal-300/25 disabled:opacity-40">
              {songStep ? `${songStep}…` : sketch.full ? "Write the full song again" : "Make it a full song"}
            </button>
            {songDone ? (
              <p className="mt-2 text-teal-100">
                Done: {songDone.bars} bars{songDone.vocals ? ", with lyrics (see Lyrics) and a Vocal melody track to sing along to" : ""}.
                {songDone.skipped.length ? ` Couldn't write: ${songDone.skipped.join(", ")}.` : ""}
              </p>
            ) : null}
          </fieldset>
          {sketch.full && onProduce ? (
            <div className="mt-3 border-t border-white/10 pt-3">
              <p className="text-sm text-white">
                Produce it: turn this song into finished audio{sketch.full === "vocals" ? " with a sung vocal" : ""}, made by ACE-Step, an open-source AI music model. It follows your song&apos;s style, tempo, key{sketch.full === "vocals" ? ", sections and lyrics" : " and sections"}, and plays its own performance of them. Takes a minute or two, or a few minutes more when the music studio has to start up first.
              </p>
              <button type="button" disabled={busy} onClick={() => void produce()} className="mt-2 rounded-full bg-teal-300 px-4 py-1.5 text-sm font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-50">
                {produceStep ? `${produceStep}…` : produced !== null || sketch.produced ? "Produce it again" : "Produce this song"}
              </button>
              {produced !== null ? (
                <p className="mt-2 text-teal-100">
                  Done: {Math.round(produced)} seconds of finished audio on the &quot;Produced (AI)&quot; track, in place of the written parts. Press Undo to bring the parts back; producing again replaces the audio.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
