/**
 * "Generate a part": the request the timeline sends, the instructions given to the model, and the
 * checks applied to what comes back. The model writes notes (MIDI), never audio, so every result
 * stays editable in the piano roll. Pure functions, shared by the API route and the tests.
 */
import type { InstrumentId, Note } from "./model";

export const INSTRUMENT_IDS: InstrumentId[] = ["keys", "bass", "lead", "pad", "drums"];
export const MAX_BARS = 16;
const MAX_CONTEXT_NOTES = 400;
const MAX_NOTES = 512;
/** Notes are rounded to 1/48 of a beat, which fits both 16ths and triplets. */
const GRID = 1 / 48;

export type ContextPart = { instrument: InstrumentId; name: string; notes: Note[] };

export type PartRequest = {
  prompt: string;
  instrument: InstrumentId;
  tempo: number;
  beatsPerBar: number;
  bars: number;
  key?: string;
  /** One chord per bar; repeats if shorter than the part. */
  chords?: string[];
  /** Other MIDI parts playing during the part, in beats from its start. */
  context?: ContextPart[];
};

export type PartResult = { notes: Note[]; summary: string };

/** Comfortable playing ranges, so a bass stays low and a lead stays up top. */
export const RANGES: Record<Exclude<InstrumentId, "drums">, [number, number]> = {
  bass: [28, 60],
  keys: [36, 96],
  lead: [55, 96],
  pad: [40, 84],
};

export const DRUM_MAP: Record<number, string> = {
  36: "kick",
  38: "snare",
  37: "rim",
  39: "clap",
  42: "closed hi-hat",
  46: "open hi-hat",
  43: "low tom",
  47: "mid tom",
  50: "high tom",
  49: "crash",
  51: "ride",
};

const INSTRUMENT_WORDS: Record<InstrumentId, string> = { keys: "piano", bass: "bass", lead: "synth lead", pad: "synth pad", drums: "drum kit" };

const clampNumber = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
};
const cleanText = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max) : "");

/** Validates and trims a request from the browser. Returns an error message for bad input. */
export function parsePartRequest(body: unknown): { ok: true; request: PartRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send the part details as JSON." };
  const raw = body as Record<string, unknown>;
  const prompt = cleanText(raw.prompt, 500);
  if (!prompt) return { ok: false, error: "Describe the part you want." };
  const instrument = INSTRUMENT_IDS.includes(raw.instrument as InstrumentId) ? (raw.instrument as InstrumentId) : null;
  if (!instrument) return { ok: false, error: "Choose an instrument." };
  const chords = Array.isArray(raw.chords) ? raw.chords.map((chord) => cleanText(chord, 12)).filter(Boolean).slice(0, 32) : [];
  let budget = MAX_CONTEXT_NOTES;
  const context: ContextPart[] = [];
  if (Array.isArray(raw.context)) {
    for (const part of raw.context.slice(0, 8)) {
      if (!part || typeof part !== "object" || budget <= 0) continue;
      const p = part as Record<string, unknown>;
      if (!INSTRUMENT_IDS.includes(p.instrument as InstrumentId) || !Array.isArray(p.notes)) continue;
      const notes = (p.notes as unknown[])
        .slice(0, budget)
        .map((n) => n as Record<string, unknown>)
        .map((n) => ({ pitch: Math.round(clampNumber(n.pitch, 0, 127, 60)), start: clampNumber(n.start, 0, 1024, 0), length: clampNumber(n.length, 0.01, 64, 0.25), velocity: Math.round(clampNumber(n.velocity, 1, 127, 100)) }));
      budget -= notes.length;
      context.push({ instrument: p.instrument as InstrumentId, name: cleanText(p.name, 40) || "Part", notes });
    }
  }
  return {
    ok: true,
    request: {
      prompt,
      instrument,
      tempo: Math.round(clampNumber(raw.tempo, 40, 240, 120)),
      beatsPerBar: Math.round(clampNumber(raw.beatsPerBar, 2, 7, 4)),
      bars: Math.round(clampNumber(raw.bars, 1, MAX_BARS, 4)),
      key: cleanText(raw.key, 40) || undefined,
      chords: chords.length ? chords : undefined,
      context: context.length ? context : undefined,
    },
  };
}

/** JSON Schema for the model's answer (strict structured output). */
export const PART_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "notes"],
  properties: {
    summary: { type: "string" },
    notes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["pitch", "start", "length", "velocity"],
        properties: {
          pitch: { type: "integer" },
          start: { type: "number" },
          length: { type: "number" },
          velocity: { type: "integer" },
        },
      },
    },
  },
} as const;

/** Compact text for other parts: drums by name, melodic notes as name@beat. */
function describeContext(part: ContextPart, totalBeats: number) {
  const inRange = part.notes.filter((note) => note.start < totalBeats).sort((a, b) => a.start - b.start);
  if (part.instrument === "drums") {
    const byDrum = new Map<string, number[]>();
    for (const note of inRange) {
      const name = DRUM_MAP[note.pitch] ?? `drum ${note.pitch}`;
      byDrum.set(name, [...(byDrum.get(name) ?? []), +note.start.toFixed(3)]);
    }
    return `${part.name} (drums): ${[...byDrum].map(([name, beats]) => `${name} at beats ${beats.join(", ")}`).join("; ")}`;
  }
  return `${part.name} (${INSTRUMENT_WORDS[part.instrument]}), pitch@start+length in beats: ${inRange.map((note) => `${note.pitch}@${+note.start.toFixed(3)}+${+note.length.toFixed(3)}`).join(" ")}`;
}

/** The chat messages for the model. */
export function buildPartMessages(request: PartRequest) {
  const totalBeats = request.bars * request.beatsPerBar;
  const isDrums = request.instrument === "drums";
  const range = isDrums ? null : RANGES[request.instrument as Exclude<InstrumentId, "drums">];
  const system = [
    "You are a session musician writing one MIDI part for a song in a music editor.",
    "Return JSON with `notes` and a one-sentence `summary` of what you wrote (mention the key or groove you used).",
    `Times are in beats: beat 0 is the first beat of the part, the part is ${request.bars} bars of ${request.beatsPerBar} beats (${totalBeats} beats in total), so every note must start at or after 0 and end by ${totalBeats}.`,
    "`length` is in beats; `velocity` is 1-127 (use dynamics: accents around 100-120, ghost notes 40-70).",
    isDrums
      ? `This is a drum part. Use only these General MIDI drum numbers as pitch: ${Object.entries(DRUM_MAP).map(([n, name]) => `${n}=${name}`).join(", ")}. Drum lengths can be 0.25.`
      : `Instrument: ${INSTRUMENT_WORDS[request.instrument]}. Keep pitches between ${range![0]} and ${range![1]} (MIDI numbers, 60 = middle C).`,
    "Follow the key and chords when given: on each bar, favour chord tones on strong beats. Fit the rhythm to the other parts when they are listed (for example, a bass that locks to the kick).",
    "Make it musical and idiomatic for the style asked for, with some variation between bars, not a single repeated note. Keep it playable.",
  ].join("\n");
  const lines = [`Part to write: ${request.prompt}`, `Tempo: ${request.tempo} BPM.`];
  if (request.key) lines.push(`Key: ${request.key}.`);
  if (request.chords?.length) lines.push(`Chords, one per bar starting at bar 1 (the progression repeats if shorter than the part): ${request.chords.join(" | ")}.`);
  if (!request.key && !request.chords?.length) lines.push("No key or chords were given: choose ones that suit the request.");
  if (request.context?.length) lines.push("Other parts playing at the same time:", ...request.context.map((part) => `- ${describeContext(part, totalBeats)}`));
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: lines.join("\n") },
  ];
}

/**
 * Checks the model's notes: in range for the instrument, inside the part, rounded to the grid,
 * sorted, without exact duplicates. Anything unusable is dropped, never guessed.
 */
export function sanitizeNotes(raw: unknown, request: PartRequest): Note[] {
  if (!Array.isArray(raw)) return [];
  const totalBeats = request.bars * request.beatsPerBar;
  const isDrums = request.instrument === "drums";
  const range = isDrums ? null : RANGES[request.instrument as Exclude<InstrumentId, "drums">];
  const seen = new Set<string>();
  const notes: Note[] = [];
  for (const item of raw.slice(0, MAX_NOTES * 2)) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    if (typeof n.pitch !== "number" || typeof n.start !== "number" || !Number.isFinite(n.pitch) || !Number.isFinite(n.start)) continue;
    let pitch = Math.round(n.pitch);
    if (isDrums) {
      if (!DRUM_MAP[pitch]) {
        // Common alternates: acoustic kick, electric snare, pedal hi-hat, other cymbals.
        const alias: Record<number, number> = { 35: 36, 40: 38, 44: 42, 57: 49, 59: 51, 41: 43, 45: 47, 48: 50 };
        if (!alias[pitch]) continue;
        pitch = alias[pitch];
      }
    } else {
      // Move out-of-range notes by octaves rather than dropping them.
      while (pitch < range![0]) pitch += 12;
      while (pitch > range![1]) pitch -= 12;
      if (pitch < range![0]) continue;
    }
    const start = Math.round(n.start / GRID) * GRID;
    if (start < 0 || start >= totalBeats) continue;
    const rawLength = typeof n.length === "number" && Number.isFinite(n.length) ? n.length : 0.25;
    const length = Math.min(totalBeats - start, Math.max(GRID * 3, Math.round(rawLength / GRID) * GRID));
    const velocity = Math.round(clampNumber(n.velocity, 1, 127, 100));
    const key = `${pitch}@${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ pitch, start: +start.toFixed(4), length: +length.toFixed(4), velocity });
    if (notes.length >= MAX_NOTES) break;
  }
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Reads the model's JSON answer, tolerating code fences or text around it. */
export function parseModelAnswer(text: string, request: PartRequest): PartResult | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as { notes?: unknown; summary?: unknown };
    const notes = sanitizeNotes(data.notes, request);
    return { notes, summary: cleanText(data.summary, 300) };
  } catch {
    return null;
  }
}
