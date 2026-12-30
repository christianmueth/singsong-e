/**
 * "Generate a part": the request the timeline sends, the instructions given to the model, and the
 * checks applied to what comes back. The model writes notes (MIDI), never audio, so every result
 * stays editable in the piano roll. Pure functions, shared by the API route and the tests.
 */
import { DRUM_NAMES, getInstrument, INSTRUMENT_DEFS, isDrumKit, isInstrument } from "./instruments";
import type { InstrumentId, Note } from "./model";
import { humanize } from "./humanize";
import { cleanForm, FORM_CHOICES, type SongForm } from "./arrange";
import { fillChordVoicings, fitToKey, parseKey, ROLE_ORDER, type Role } from "./theory";

export const MAX_BARS = 16;
const MAX_CONTEXT_NOTES = 400;
const MAX_NOTES = 512;
/** Notes are rounded to 1/48 of a beat, which fits both 16ths and triplets. */
const GRID = 1 / 48;

export type ContextPart = { instrument: InstrumentId; name: string; notes: Note[] };

/** "auto" lets the model choose the instrument. */
export const AUTO = "auto";

export type PartRequest = {
  prompt: string;
  instrument: InstrumentId | typeof AUTO;
  tempo: number;
  beatsPerBar: number;
  bars: number;
  key?: string;
  /** One chord per bar; repeats if shorter than the part. */
  chords?: string[];
  /** Other MIDI parts playing during the part, in beats from its start. */
  context?: ContextPart[];
  /** How many different versions to write (1 or 3). */
  versions?: number;
  /** Change an existing part instead of writing a new one. */
  revise?: { notes: Note[]; instruction: string };
  /** Nudge notes that clash with the key (used for song sketches). */
  fitKey?: boolean;
  /** Groups the requests of one song sketch, which count as a single action. */
  sketchId?: string;
  /** The part's job in a song sketch; a "chords" part is made sure to play chords. */
  role?: Role;
  /** The song's style sheet from its plan (groove, drum pattern, bass approach, harmony, era), so every part plays in that idiom. */
  style?: string;
};

export type PartResult = { instrument: InstrumentId; notes: Note[]; summary: string };

/** Drum numbers the kits play, with names for the AI. */
export const DRUM_MAP: Record<number, string> = Object.fromEntries(Object.entries(DRUM_NAMES).map(([pitch, name]) => [pitch, name.toLowerCase()]));
const DRUM_ALIASES: Record<number, number> = { 35: 36, 40: 38, 44: 42, 57: 49, 59: 51, 41: 43, 45: 47, 48: 50, 63: 62, 69: 70, 82: 70 };

/** Comfortable playing range, so a bass stays low and a lead stays up top. */
const rangeOf = (id: InstrumentId) => getInstrument(id).range;
const wordsFor = (id: InstrumentId) => getInstrument(id).words;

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
  const instrument = raw.instrument === AUTO ? AUTO : isInstrument(raw.instrument) ? raw.instrument : null;
  if (!instrument) return { ok: false, error: "Choose an instrument." };
  const readNotes = (list: unknown[], max: number) =>
    list
      .slice(0, max)
      .map((n) => (n && typeof n === "object" ? (n as Record<string, unknown>) : {}))
      .map((n) => ({ pitch: Math.round(clampNumber(n.pitch, 0, 127, 60)), start: clampNumber(n.start, 0, 1024, 0), length: clampNumber(n.length, 0.01, 64, 0.25), velocity: Math.round(clampNumber(n.velocity, 1, 127, 100)) }));
  let revise: PartRequest["revise"];
  if (raw.revise && typeof raw.revise === "object") {
    const r = raw.revise as Record<string, unknown>;
    const instruction = cleanText(r.instruction, 300);
    if (instruction && Array.isArray(r.notes)) revise = { notes: readNotes(r.notes, MAX_NOTES), instruction };
  }
  if (revise && instrument === AUTO) return { ok: false, error: "Choose an instrument." };
  const chords = Array.isArray(raw.chords) ? raw.chords.map((chord) => cleanText(chord, 12)).filter(Boolean).slice(0, 32) : [];
  let budget = MAX_CONTEXT_NOTES;
  const context: ContextPart[] = [];
  if (Array.isArray(raw.context)) {
    for (const part of raw.context.slice(0, 8)) {
      if (!part || typeof part !== "object" || budget <= 0) continue;
      const p = part as Record<string, unknown>;
      if (!isInstrument(p.instrument) || !Array.isArray(p.notes)) continue;
      const notes = readNotes(p.notes as unknown[], budget);
      budget -= notes.length;
      context.push({ instrument: p.instrument, name: cleanText(p.name, 40) || "Part", notes });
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
      versions: revise ? 1 : raw.versions === 3 ? 3 : 1,
      revise,
      fitKey: raw.fitKey === true,
      role: ROLE_ORDER.includes(raw.role as Role) ? (raw.role as Role) : undefined,
      style: cleanText(raw.style, STYLE_MAX) || undefined,
      sketchId: typeof raw.sketchId === "string" && /^[\w-]{8,64}$/.test(raw.sketchId) ? raw.sketchId : undefined,
    },
  };
}

/** JSON Schema for the model's answer (strict structured output). */
export function partSchema(request: Pick<PartRequest, "instrument">) {
  if (request.instrument !== AUTO) return PART_SCHEMA;
  return {
    ...PART_SCHEMA,
    required: ["instrument", ...PART_SCHEMA.required],
    properties: { instrument: { type: "string", enum: INSTRUMENT_DEFS.map((def) => def.id) }, ...PART_SCHEMA.properties },
  };
}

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
  if (isDrumKit(part.instrument)) {
    const byDrum = new Map<string, number[]>();
    for (const note of inRange) {
      const name = DRUM_MAP[note.pitch] ?? `drum ${note.pitch}`;
      byDrum.set(name, [...(byDrum.get(name) ?? []), +note.start.toFixed(3)]);
    }
    return `${part.name} (drums): ${[...byDrum].map(([name, beats]) => `${name} at beats ${beats.join(", ")}`).join("; ")}`;
  }
  return `${part.name} (${wordsFor(part.instrument)}), pitch@start+length in beats: ${inRange.map((note) => `${note.pitch}@${+note.start.toFixed(3)}+${+note.length.toFixed(3)}`).join(" ")}`;
}

/** One line per instrument, for when the model chooses. */
const instrumentMenu = () => INSTRUMENT_DEFS.map((def) => `${def.id} (${def.words})`).join("; ");

/** Different directions for the versions, so the three takes don't sound alike. */
const VERSION_HINTS = [
  "",
  "This is an alternative take: choose a clearly different rhythm and contour from the most obvious idea.",
  "This is a contrasting take: change the density or register (for example sparser and higher, or busier and lower) while still fitting the song.",
];

const notesText = (notes: Note[]) => notes.map((note) => `${note.pitch}@${+note.start.toFixed(3)}+${+note.length.toFixed(3)}v${note.velocity}`).join(" ");

/** The chat messages for the model. `variant` (0-2) picks a different direction for each version. */
export function buildPartMessages(request: PartRequest, variant = 0) {
  const totalBeats = request.bars * request.beatsPerBar;
  const auto = request.instrument === AUTO;
  const isDrums = !auto && isDrumKit(request.instrument);
  const instrumentLine = auto
    ? `Choose the instrument that best suits the request and the other parts, and return its id as \`instrument\`. Options: ${instrumentMenu()}. For a drum kit, use only these General MIDI drum numbers as pitch: ${Object.entries(DRUM_MAP).map(([n, name]) => `${n}=${name}`).join(", ")}. For other instruments, keep to a range a real player would use (MIDI numbers, 60 = middle C).`
    : isDrums
      ? `This is a drum part for a ${wordsFor(request.instrument)}. Use only these General MIDI drum numbers as pitch: ${Object.entries(DRUM_MAP).map(([n, name]) => `${n}=${name}`).join(", ")}. Drum lengths can be 0.25.`
      : `Instrument: ${wordsFor(request.instrument)}. Write idiomatically for it (for example, voicings and phrasing a real player would use). Keep pitches between ${rangeOf(request.instrument)[0]} and ${rangeOf(request.instrument)[1]} (MIDI numbers, 60 = middle C).`;
  const system = [
    "You are a top session musician writing one MIDI part for a professionally produced record in the style asked for, in a music editor. Play the way the best players in that genre and era actually play it, drawing on its real recordings: its grooves, licks, voicings and feel, never a generic version of it.",
    "Return JSON with `notes` and a one-sentence `summary` of what you wrote (mention the key or groove you used).",
    `Times are in beats: beat 0 is the first beat of the part, the part is ${request.bars} bars of ${request.beatsPerBar} beats (${totalBeats} beats in total), so every note must start at or after 0 and end by ${totalBeats}.`,
    "`length` is in beats; `velocity` is 1-127 (use dynamics: accents around 100-120, ghost notes 40-70).",
    instrumentLine,
    "Follow the key and chords when given: on each bar, favour chord tones on strong beats, with passing, neighbour and approach notes between them (and blue notes, chromatic approaches or tensions such as 9ths, 11ths and 13ths where the style uses them). Fit the rhythm to the other parts when they are listed (for example, a bass that locks to the kick, a melody that answers in the gaps).",
    "Use the genre's own time feel (straight, swung, shuffled, half-time or double-time) and its rhythmic vocabulary: syncopation, anticipations that push a chord change early, off-beat accents, rests. Keep it playable.",
    `Shape it like a real phrase, never one bar looped: ${request.bars >= 8 ? "bars 1-4 state an idea, bars 5-8 answer it (vary the rhythm or contour, then a turnaround or cadence in the last bar that leads back to the top)" : "a statement and an answer, ending on a turnaround"}. Build it from a short motif and develop it (repeat, sequence, vary, extend); leave space; shape the dynamics across the phrase. No two halves of the part should be identical.`,
    "Drums: the genre's signature groove (kick, snare or rim and a hi-hat or ride pattern) with accents and soft ghost notes, small variations from bar to bar (an open hat, an extra kick, a cymbal accent), and a fill into the last bar. Bass: lock to the kick, roots on strong beats with passing, approach and octave notes, and the genre's own movement (walking, pedal, riff or syncopated). Chords: full, smooth voicings (inversions that move little between chords, with added 9ths, sus or 7ths where the style uses them) in a rhythmic comping pattern that suits the groove, not whole notes. Lead: a singable, memorable motif with a clear shape and a peak, call and answer between phrases.",
    request.style ? `The song's style sheet (play in this idiom): ${request.style}` : "",
    request.beatsPerBar === 3 ? "The song is in 3/4: think in a waltz feel (a strong first beat, lighter second and third beats), not in 4/4." : "",
    request.role === "chords" || (!isDrums && /\b(chords?|comping|pad|strum)/i.test(request.prompt))
      ? "This part plays chords: sound each chord as 3 or 4 notes that start together (a voicing), never as single notes."
      : "",
    VERSION_HINTS[variant] ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  const lines = [request.revise ? `The part was written for: ${request.prompt}` : `Part to write: ${request.prompt}`, `Tempo: ${request.tempo} BPM.`];
  if (request.key) lines.push(`Key: ${request.key}.`);
  if (request.chords?.length) lines.push(`Chords, one per bar starting at bar 1 (the progression repeats if shorter than the part): ${request.chords.join(" | ")}.`);
  if (!request.key && !request.chords?.length) lines.push("No key or chords were given: choose ones that suit the request.");
  if (request.context?.length) lines.push("Other parts playing at the same time:", ...request.context.map((part) => `- ${describeContext(part, totalBeats)}`));
  if (request.revise) {
    lines.push(`The current part, as pitch@start+length v velocity: ${notesText(request.revise.notes)}`);
    lines.push(`Change it like this: ${request.revise.instruction}. Keep what isn't asked to change, and return the whole part.`);
  }
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: lines.join("\n") },
  ];
}

/**
 * Checks the model's notes: in range for the instrument, inside the part, rounded to the grid,
 * sorted, without exact duplicates. Anything unusable is dropped, never guessed.
 */
export function sanitizeNotes(raw: unknown, request: PartRequest, snap = true): Note[] {
  if (!Array.isArray(raw)) return [];
  const instrument = request.instrument === AUTO ? "piano" : request.instrument;
  const totalBeats = request.bars * request.beatsPerBar;
  const isDrums = isDrumKit(instrument);
  const range = rangeOf(instrument);
  const seen = new Set<string>();
  let notes: Note[] = [];
  for (const item of raw.slice(0, MAX_NOTES * 2)) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    if (typeof n.pitch !== "number" || typeof n.start !== "number" || !Number.isFinite(n.pitch) || !Number.isFinite(n.start)) continue;
    let pitch = Math.round(n.pitch);
    if (isDrums) {
      if (!DRUM_MAP[pitch]) {
        // Common alternates: acoustic kick, electric snare, pedal hi-hat, other cymbals and percussion.
        if (!DRUM_ALIASES[pitch]) continue;
        pitch = DRUM_ALIASES[pitch];
      }
    } else {
      // Move out-of-range notes by octaves rather than dropping them.
      while (pitch < range[0]) pitch += 12;
      while (pitch > range[1]) pitch -= 12;
      if (pitch < range[0]) continue;
    }
    const start = snap ? Math.round(n.start / GRID) * GRID : n.start;
    if (start < 0 || start >= totalBeats) continue;
    const rawLength = typeof n.length === "number" && Number.isFinite(n.length) ? n.length : 0.25;
    const length = Math.min(totalBeats - start, Math.max(GRID * 3, snap ? Math.round(rawLength / GRID) * GRID : rawLength));
    const velocity = Math.round(clampNumber(n.velocity, 1, 127, 100));
    const key = `${pitch}@${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ pitch, start: +start.toFixed(4), length: +length.toFixed(4), velocity });
    if (notes.length >= MAX_NOTES) break;
  }
  if (request.fitKey && !isDrums) notes = fitToKey(notes, parseKey(request.key), request.chords, request.beatsPerBar);
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The JSON object in a model answer, tolerating code fences or text around it. */
function readJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(text.slice(start, end + 1));
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Reads the model's answer. When the model chose the instrument, an unknown choice falls back to piano. */
export function parseModelAnswer(text: string, request: PartRequest): PartResult | null {
  const data = readJson(text);
  if (!data) return null;
  const instrument = request.instrument !== AUTO ? request.instrument : isInstrument(data.instrument) ? data.instrument : "piano";
  let notes = sanitizeNotes(data.notes, { ...request, instrument });
  // A chord part that came back as single notes gets its chords filled in.
  if (request.role === "chords" && !isDrumKit(instrument)) notes = fillChordVoicings(notes, request.chords, request.beatsPerBar, rangeOf(instrument));
  // The model writes on the grid; a player does not. Seeded from the notes, so an answer always comes out the same.
  const seed = notes.reduce((sum, note) => (sum * 31 + note.pitch * 7 + Math.round(note.start * 48)) >>> 0, 17);
  const totalBeats = request.bars * request.beatsPerBar;
  notes = humanize(notes, { tempo: request.tempo, beatsPerBar: request.beatsPerBar, drums: isDrumKit(instrument), seed }).filter((note) => note.start < totalBeats);
  return { instrument, notes, summary: cleanText(data.summary, 300) };
}

/* ---------- Start a song: one request plans the song, then each part is written in turn ---------- */

export const SKETCH_BARS = 8;
/** Characters kept of a song's style sheet. */
export const STYLE_MAX = 600;

export type PlanRequest = { prompt: string; beatsPerBar: number; bars: number; tempo: number; tempoLocked: boolean; key?: string; chords?: string[]; /** When false the plan may choose 3/4 or 4/4. */ meterLocked?: boolean };
export type SongPlan = {
  title: string;
  tempo: number;
  /** 3 (a waltz feel) or 4; the project's own when its meter was fixed. */
  beatsPerBar: number;
  key: string;
  chords: string[];
  feel: string;
  /** The style sheet every part follows: time feel, drum groove, bass approach, harmony, signature sounds, era. */
  style: string;
  parts: { role: Role; instrument: InstrumentId; description: string }[];
};

const DEFAULT_INSTRUMENT: Record<Role, InstrumentId> = { drums: "drums", bass: "bass", chords: "piano", melody: "lead" };

export function parsePlanRequest(body: unknown): { ok: true; request: PlanRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send the song details as JSON." };
  const raw = body as Record<string, unknown>;
  const prompt = cleanText(raw.prompt, 300);
  if (!prompt) return { ok: false, error: "Describe the song you want." };
  return {
    ok: true,
    request: {
      prompt,
      beatsPerBar: Math.round(clampNumber(raw.beatsPerBar, 2, 7, 4)),
      bars: Math.round(clampNumber(raw.bars, 4, MAX_BARS, SKETCH_BARS)),
      tempo: Math.round(clampNumber(raw.tempo, 40, 240, 120)),
      tempoLocked: raw.tempoLocked === true,
      meterLocked: raw.meterLocked !== false,
      key: cleanText(raw.key, 40) || undefined,
      chords: Array.isArray(raw.chords) ? raw.chords.map((chord) => cleanText(chord, 12)).filter(Boolean).slice(0, MAX_BARS) : undefined,
    },
  };
}

export const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "tempo", "beatsPerBar", "key", "chords", "feel", "style", "parts"],
  properties: {
    title: { type: "string" },
    tempo: { type: "integer" },
    beatsPerBar: { type: "integer", enum: [3, 4] },
    key: { type: "string" },
    chords: { type: "array", items: { type: "string" } },
    feel: { type: "string" },
    style: { type: "string" },
    parts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["role", "instrument", "description"],
        properties: {
          role: { type: "string", enum: ROLE_ORDER },
          instrument: { type: "string", enum: INSTRUMENT_DEFS.map((def) => def.id) },
          description: { type: "string" },
        },
      },
    },
  },
} as const;

export function buildPlanMessages(request: PlanRequest) {
  const system = [
    "You are a professional record producer planning a short song sketch that a music editor will then write part by part. Think like a producer making a finished record, not a demo: choose the instruments, groove and register so the parts sit together the way they would on a professional album in that style.",
    `Plan ${request.bars} bars. Return JSON with: a short \`title\`; \`tempo\` in BPM (typical for the genre); \`beatsPerBar\`, ${request.meterLocked === false ? "3 for a waltz or 6/8-style lilt, else 4" : `${request.beatsPerBar} (the project's time signature is fixed)`}; \`key\` such as "A minor"; \`chords\`, exactly ${request.bars} chord names, one per bar (names such as Am, Fmaj7, G/B, E7, Dm9, Bb/C); \`feel\`, one sentence on the style and groove; \`style\`, the style sheet described below; and \`parts\`, exactly four, in this order: drums, bass, chords, melody.`,
    "Harmony: use the genre's real harmonic language, not a default four-chord loop unless the style is built on one: for example blues-based I-IV-V with dominant 7ths and riffs for rock and blues, ii-V movement and extended chords (7ths, 9ths, 13ths) for jazz, soul and R&B, modal colour (Dorian, Mixolydian) for funk and folk, borrowed chords (bVI, bVII, iv) and secondary dominants for pop and ballads, power chords for hard rock and metal. Give the progression a sense of direction: tension and release, and a cadence or turnaround in the last bar.",
    "`style` is a style sheet for the session players, 3-5 short sentences: the sub-genre and era it draws on; the time feel (straight, swung, shuffled, half-time); the signature drum groove (where the kick and snare fall, hats or ride, ghost notes); how the bass moves; the harmonic and melodic vocabulary (scales, blue notes, tensions, typical licks); and the signature sounds and techniques of the genre. Be concrete and specific to this style, the way a producer briefs a band.",
    "For each part give its `role`, the `instrument` id that best suits the style, and a `description`: one or two sentences a session player could follow (rhythm, register, energy), specific to the genre.",
    `Instrument ids: ${instrumentMenu()}. Drums must use a drum kit; bass a bass instrument. Prefer the real recorded instruments (ids starting with "r", such as rpiano, rdrums, rupright, rstrings) for acoustic styles: they sound like a record; use synths when the style is electronic.`,
    "If the request names a song or an artist, write an ORIGINAL song in that style: capture its genre, tempo, time feel, instrumentation, production and mood, but never copy its melody, lyrics, title or exact chord progression. Say in `feel` which style elements you are using.",
    request.tempoLocked ? `The tempo is fixed at ${request.tempo} BPM: return exactly that.` : "",
    request.key ? `The project already has music in ${request.key}${request.chords?.length ? ` over the chords ${request.chords.join(" | ")}` : ""}: use that key${request.chords?.length ? " and those chords" : ""}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: `The song: ${request.prompt}` },
  ];
}

/** Reads and repairs a plan: tempo in range, one chord per bar, the four parts in order. */
export function parsePlan(text: string, request: PlanRequest): SongPlan | null {
  const data = readJson(text);
  if (!data) return null;
  const chords = Array.isArray(data.chords) ? data.chords.map((chord) => cleanText(chord, 12)).filter(Boolean) : [];
  const rawParts = Array.isArray(data.parts) ? data.parts : [];
  const parts = ROLE_ORDER.map((role) => {
    const found = rawParts.find((p) => p && typeof p === "object" && (p as Record<string, unknown>).role === role) as Record<string, unknown> | undefined;
    let instrument = found && isInstrument(found.instrument) ? found.instrument : DEFAULT_INSTRUMENT[role];
    // Keep each role on a sensible instrument: a drum kit for drums, and never a kit elsewhere.
    if ((role === "drums") !== isDrumKit(instrument)) instrument = DEFAULT_INSTRUMENT[role];
    if (role === "bass" && getInstrument(instrument).category !== "Bass") instrument = DEFAULT_INSTRUMENT.bass;
    return { role, instrument, description: cleanText(found?.description, 300) || `A ${role} part that suits the song` };
  });
  return {
    title: cleanText(data.title, 60) || "Untitled sketch",
    tempo: request.tempoLocked ? request.tempo : Math.round(clampNumber(data.tempo, 60, 180, request.tempo)),
    beatsPerBar: request.meterLocked === false ? (data.beatsPerBar === 3 ? 3 : 4) : request.beatsPerBar,
    key: cleanText(data.key, 40) || "C major",
    chords: chords.length ? Array.from({ length: request.bars }, (_, index) => chords[index % chords.length]) : [],
    feel: cleanText(data.feel, 300),
    style: cleanText(data.style, STYLE_MAX),
    parts,
  };
}
/* ---------- Make it a full song: chords and ideas for a chorus and bridge, and optional lyrics ---------- */

export type ArrangeRequest = { plan: Pick<SongPlan, "title" | "key" | "chords" | "feel" | "tempo"> & { style?: string }; vocals: boolean; beatsPerBar: number };
export type Arrangement = {
  chorusChords: string[];
  bridgeChords: string[];
  chorusIdea: string;
  bridgeIdea: string;
  /** How the second verse develops the first (it is written again, not copied). */
  verse2Idea: string;
  /** Section lengths in bars, chosen for the genre. */
  form: SongForm;
  /** One line per two bars of each section; empty when the song is instrumental. */
  lyrics: { verse1: string[]; verse2: string[]; chorus: string[]; bridge: string[] };
};

/** The form's choices and what genres use them, for the arrangement prompt. */
const FORM_GUIDE = `Also return \`form\`: how many bars each section runs, chosen the way records in this genre are really built, not a default. Choices: intro ${FORM_CHOICES.intro.join("/")}, verse ${FORM_CHOICES.verse.join("/")}, chorus ${FORM_CHOICES.chorus.join("/")}, bridge ${FORM_CHOICES.bridge.join("/")}, lastChorus ${FORM_CHOICES.lastChorus.join("/")} (16 is a double last chorus), outro ${FORM_CHOICES.outro.join("/")}. For example: dance and house use long intros (16) and 16-bar choruses (drops); hip-hop uses 16-bar verses and 8-bar hooks; punk and pop-punk a 2-bar intro, 8-bar sections and a short 4-bar bridge; ballads and folk a gentle 4- or 8-bar intro and 16-bar verses; pop often a double last chorus and an 8-bar bridge; ambient and cinematic music long intros and outros.`;

const cleanChords = (value: unknown, bars: number) => {
  const list = Array.isArray(value) ? value.map((chord) => cleanText(chord, 12)).filter(Boolean) : [];
  return list.length ? Array.from({ length: bars }, (_, index) => list[index % list.length]) : [];
};
const cleanLines = (value: unknown, most = 8) => (Array.isArray(value) ? value.map((line) => cleanText(line, 80)).filter(Boolean).slice(0, most) : []);

export function parseArrangeRequest(body: unknown): { ok: true; request: ArrangeRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send the song details as JSON." };
  const raw = body as Record<string, unknown>;
  const plan = raw.plan && typeof raw.plan === "object" ? (raw.plan as Record<string, unknown>) : null;
  if (!plan) return { ok: false, error: "Write a sketch first." };
  const chords = cleanChords(plan.chords, SKETCH_BARS);
  return {
    ok: true,
    request: {
      plan: { title: cleanText(plan.title, 60) || "Untitled", key: cleanText(plan.key, 40) || "C major", chords, feel: cleanText(plan.feel, 300), tempo: Math.round(clampNumber(plan.tempo, 40, 240, 120)), style: cleanText(plan.style, STYLE_MAX) || undefined },
      vocals: raw.vocals === true,
      beatsPerBar: Math.round(clampNumber(raw.beatsPerBar, 2, 7, 4)),
    },
  };
}

export function arrangeSchema(vocals: boolean) {
  const lines = { type: "array", items: { type: "string" } };
  const base = {
    chorusChords: { type: "array", items: { type: "string" } },
    bridgeChords: { type: "array", items: { type: "string" } },
    chorusIdea: { type: "string" },
    bridgeIdea: { type: "string" },
    verse2Idea: { type: "string" },
    form: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(FORM_CHOICES),
      properties: Object.fromEntries(Object.entries(FORM_CHOICES).map(([key, choices]) => [key, { type: "integer", enum: [...choices] }])),
    },
  };
  const lyrics = { type: "object", additionalProperties: false, required: ["verse1", "verse2", "chorus", "bridge"], properties: { verse1: lines, verse2: lines, chorus: lines, bridge: lines } };
  return {
    type: "object",
    additionalProperties: false,
    required: [...Object.keys(base), ...(vocals ? ["lyrics"] : [])],
    properties: vocals ? { ...base, lyrics } : base,
  };
}

export function buildArrangeMessages(request: ArrangeRequest) {
  const { plan } = request;
  const system = [
    "You are a songwriter turning an 8-bar verse sketch into a full song: intro, verse, chorus, verse, chorus, bridge, chorus, outro. Parts are written 8 bars at a time; a 16-bar section plays its 8 bars twice (a 16-bar verse plays the verse, then its developed second version).",
    `Return JSON with \`chorusChords\` and \`bridgeChords\`, exactly ${SKETCH_BARS} chord names each, one per bar, in the song's key and the genre's harmonic language. The chorus should lift (for example start on the IV, the relative major or a borrowed chord, with a faster harmonic rhythm or a strong cadence) and the bridge should contrast (a new tonal area, a pedal note, a modal shift or a dominant build that sets up the last chorus). Connect the sections the way real songs do: the chorus's last bar is a chord that pulls onward (the V, a IV-to-V turnaround or the genre's own, such as bVII in rock or a ii-V in soul and jazz), and the bridge's last bar is the V or another dominant so the last chorus lands with a sense of arrival. Use the genre's characteristic moves where they fit (secondary dominants, a borrowed iv or bVI, suspensions that resolve, a descending bass line under the chords) rather than plain triads throughout, and don't repeat the verse progression in the chorus.`,
    "Also return `chorusIdea`, `bridgeIdea` and `verse2Idea`: one or two sentences each telling the players how their parts change, the way a producer arranges a record in this genre. Chorus: bigger (fuller drums such as an open hat or ride and crashes, a more driving bass, wider voicings, the hook melody higher). Bridge: a real contrast (a breakdown, half-time feel, a stripped-back groove or a solo, building back up at the end). Verse 2: the same chords as verse 1 but developed, never copied (busier hats or a new kick pattern, a bass line with more movement, a melody that varies the verse 1 motif).",
    FORM_GUIDE,
    request.vocals
      ? "Also write original lyrics in `lyrics`: `verse1`, `verse2`, `chorus` and `bridge`, short singable lines, one line per two bars of the section as your form sets it (an 8-bar section has four lines, a 16-bar one eight, a 4-bar bridge two). Fit the song's mood and title, use plain words, avoid cliches, and never quote existing songs."
      : "The song is instrumental: no vocals or lyrics.",
    "If the title or feel mentions an existing song or artist, the song is only in that style: write original chords and words, never theirs.",
  ].join("\n");
  const user = [`Title: ${plan.title}.`, `Feel: ${plan.feel || "not given"}.`, plan.style ? `Style sheet: ${plan.style}` : "", `Key: ${plan.key}. Tempo: ${plan.tempo} BPM, ${request.beatsPerBar} beats per bar.`, `Verse chords: ${plan.chords.join(" | ") || "not given"}.`].filter(Boolean).join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

export function parseArrangement(text: string, request: ArrangeRequest): Arrangement | null {
  const data = readJson(text);
  if (!data) return null;
  const verse = request.plan.chords.length ? request.plan.chords : ["C"];
  const lyrics = data.lyrics && typeof data.lyrics === "object" ? (data.lyrics as Record<string, unknown>) : {};
  const form = cleanForm(data.form);
  return {
    form,
    chorusChords: cleanChords(data.chorusChords, SKETCH_BARS).length ? cleanChords(data.chorusChords, SKETCH_BARS) : cleanChords(verse, SKETCH_BARS),
    bridgeChords: cleanChords(data.bridgeChords, SKETCH_BARS).length ? cleanChords(data.bridgeChords, SKETCH_BARS) : cleanChords(verse, SKETCH_BARS),
    chorusIdea: cleanText(data.chorusIdea, 300) || "Bigger and fuller than the verse.",
    bridgeIdea: cleanText(data.bridgeIdea, 300) || "A calmer contrast before the last chorus.",
    verse2Idea: cleanText(data.verse2Idea, 300) || "The same chords as the first verse, developed: busier drums, more bass movement, the melody varied.",
    lyrics: request.vocals
      ? { verse1: cleanLines(lyrics.verse1, form.verse / 2), verse2: cleanLines(lyrics.verse2, form.verse / 2), chorus: cleanLines(lyrics.chorus, form.chorus / 2), bridge: cleanLines(lyrics.bridge, form.bridge / 2) }
      : { verse1: [], verse2: [], chorus: [], bridge: [] },
  };
}