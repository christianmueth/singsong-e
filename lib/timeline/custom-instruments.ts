/**
 * Instruments people describe in their own words ("kalimba", "glassy bell pad", "sitar"). The AI either
 * picks the closest instrument SingSong-E already has, or designs a sound for one of the synth's
 * engines. A designed sound is checked and clamped here (never trusted as-is), levelled to sit with
 * the built-in sounds, and saved in the project, so it plays the same on every device and in export.
 */
import { CATEGORIES, INSTRUMENT_DEFS, registerInstrument, type Category, type Engine, type Envelope, type InstrumentDef, type Wave } from "./instruments";
import { renderMidi } from "./synth";

export type CustomInstrument = InstrumentDef & { custom: true; /** What the person typed. */ request: string };
export type DesignResult = { kind: "existing"; id: string; request: string } | { kind: "custom"; instrument: CustomInstrument };

export const CUSTOM_PREFIX = "custom-";
const MAX_NAME = 60;
/** Loudness (RMS of a two-note test phrase) of a typical built-in instrument; designed sounds match it. */
const TARGET_RMS = 0.085;
const DESIGNABLE = ["fm", "sub", "additive", "pluck", "formant"] as const;
const MELODIC_CATEGORIES: readonly Category[] = CATEGORIES.filter((category) => category !== "Drums");
const WAVES: Wave[] = ["saw", "square", "pulse", "triangle", "sine"];

const clamp = (value: unknown, low: number, high: number, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : fallback;
};
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The instruments the AI may pick from: everything melodic SingSong-E has (drum kits are left out). */
const choices = () => INSTRUMENT_DEFS.filter((def) => def.category !== "Drums");

/* ---------- What the model is asked for ---------- */

const num = { type: "number" };
export function designSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["choice", "existing", "label", "category", "low", "high", "attack", "decay", "sustain", "release", "engine", "fm", "sub", "additive", "pluck", "formant", "vibratoRate", "vibratoDepth", "tremoloRate", "tremoloDepth", "summary"],
    properties: {
      choice: { type: "string", enum: ["existing", "new"] },
      existing: { type: "string", enum: [...choices().map((def) => def.id), "none"] },
      label: { type: "string" },
      category: { type: "string", enum: MELODIC_CATEGORIES },
      low: { type: "integer" },
      high: { type: "integer" },
      attack: num,
      decay: num,
      sustain: num,
      release: num,
      engine: { type: "string", enum: DESIGNABLE },
      fm: { type: "object", additionalProperties: false, required: ["ratio", "modRatio", "index", "indexDecay"], properties: { ratio: num, modRatio: num, index: num, indexDecay: num } },
      sub: {
        type: "object",
        additionalProperties: false,
        required: ["wave", "voices", "spread", "cutoff", "filterEnv", "filterDecay", "resonance", "subLevel", "noise", "drive"],
        properties: { wave: { type: "string", enum: WAVES }, voices: { type: "integer" }, spread: num, cutoff: num, filterEnv: num, filterDecay: num, resonance: num, subLevel: num, noise: num, drive: num },
      },
      additive: {
        type: "object",
        additionalProperties: false,
        required: ["partials", "breath"],
        properties: {
          partials: { type: "array", items: { type: "object", additionalProperties: false, required: ["ratio", "level", "decay"], properties: { ratio: num, level: num, decay: num } } },
          breath: num,
        },
      },
      pluck: { type: "object", additionalProperties: false, required: ["brightness", "decay", "body"], properties: { brightness: num, decay: num, body: num } },
      formant: { type: "object", additionalProperties: false, required: ["vowel", "breath"], properties: { vowel: { type: "string", enum: ["a", "o", "u"] }, breath: num } },
      vibratoRate: num,
      vibratoDepth: num,
      tremoloRate: num,
      tremoloDepth: num,
      summary: { type: "string" },
    },
  };
}

export function buildDesignMessages(request: string) {
  const list = choices().map((def) => `${def.id}: ${def.label} (${def.words})`).join("\n");
  const system = [
    "You are a sound designer for a music app. Someone names an instrument or a sound they want.",
    'First, if one of the existing instruments below is the same instrument (or a very close one, such as a recorded version), answer choice "existing" with its id. Prefer recorded instruments when they match.',
    'Otherwise answer choice "new" and design the sound with one engine (existing must then be "none"). Fill every field; fields of engines you do not use can be 0.',
    "Engines:",
    "- fm: bells, mallets, electric pianos, glassy tones. ratio (carrier, usually 1), modRatio (1 to 14; non-integers like 3.5 give bell-like inharmonic tones), index (brightness, 0.2 to 8), indexDecay (seconds the brightness takes to fade, 0.05 to 3).",
    "- sub: analog synths, brass, strings, bass. wave, voices (1 to 7 detuned oscillators), spread (detune between voices, 0 to 0.03), cutoff (filter Hz, 100 to 12000), filterEnv (0 to 6, how far the filter opens at the start), filterDecay (seconds), resonance (0.5 to 8), subLevel (0 to 1, an octave-down sine), noise (0 to 0.3), drive (0 to 3, distortion).",
    "- additive: organs, flutes, whistles, kalimba, singing bowls. partials: up to 8 of { ratio to the note (1, 2, 3 for harmonic; e.g. 2.76 or 5.4 for metallic), level 0 to 1, decay seconds (0 means it sustains) }, breath (0 to 0.15 noise).",
    "- pluck: guitars, harps, sitar, koto, plucked strings. brightness (0.2 to 1), decay (seconds to fade, 0.3 to 8), body (tone filter Hz, 500 to 9000).",
    "- formant: voices and vowel-like pads. vowel a, o or u; breath 0 to 0.15.",
    "Envelope: attack (0.001 to 2 s), decay (0.05 to 6 s), sustain (0 to 1; 0 for percussive sounds that fade), release (0.02 to 3 s).",
    "Also: low and high, the instrument's comfortable MIDI note range (at least an octave); vibratoRate (Hz, 0 for none) and vibratoDepth (0 to 0.02); tremoloRate and tremoloDepth (0 to 0.6).",
    "label: a short name for the menu (e.g. 'Sitar'). summary: one sentence on how it will sound.",
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: `Existing instruments:\n${list}\n\nThe sound they want: ${request}` },
  ];
}

/* ---------- Checking the answer ---------- */

function engineFrom(raw: Record<string, unknown>): Engine | null {
  const kind = raw.engine;
  const vibratoDepth = clamp(raw.vibratoDepth, 0, 0.02, 0);
  const vibrato = vibratoDepth > 0 ? { rate: clamp(raw.vibratoRate, 0.5, 9, 5), depth: vibratoDepth, delay: 0.2 } : undefined;
  const tremoloDepth = clamp(raw.tremoloDepth, 0, 0.6, 0);
  const tremolo = tremoloDepth > 0 ? { rate: clamp(raw.tremoloRate, 0.5, 12, 5), depth: tremoloDepth } : undefined;
  const part = (name: string) => (raw[name] && typeof raw[name] === "object" ? (raw[name] as Record<string, unknown>) : {});
  if (kind === "fm") {
    const fm = part("fm");
    return { kind: "fm", ratio: clamp(fm.ratio, 0.5, 4, 1), modRatio: clamp(fm.modRatio, 0.25, 14, 2), index: clamp(fm.index, 0, 8, 1.5), indexDecay: clamp(fm.indexDecay, 0.02, 4, 0.3), indexFloor: 0.05, ...(tremolo ? { tremolo } : {}), ...(vibrato ? { vibrato } : {}) };
  }
  if (kind === "sub") {
    const sub = part("sub");
    const voices = Math.round(clamp(sub.voices, 1, 7, 2));
    const spread = clamp(sub.spread, 0, 0.03, 0.006);
    const detune = Array.from({ length: voices }, (_, index) => (voices === 1 ? 0 : spread * (index / (voices - 1) - 0.5) * 2));
    const wave = WAVES.includes(sub.wave as Wave) ? (sub.wave as Wave) : "saw";
    const drive = clamp(sub.drive, 0, 3, 0);
    return {
      kind: "sub",
      wave,
      ...(wave === "pulse" ? { width: 0.3 } : {}),
      detune,
      sub: clamp(sub.subLevel, 0, 1, 0) || undefined,
      noise: clamp(sub.noise, 0, 0.3, 0) || undefined,
      filter: { cutoff: clamp(sub.cutoff, 100, 12000, 2000), env: clamp(sub.filterEnv, 0, 6, 0), decay: clamp(sub.filterDecay, 0.02, 4, 0.4), q: clamp(sub.resonance, 0.5, 8, 0.9) },
      ...(drive > 0 ? { drive } : {}),
      ...(vibrato ? { vibrato } : {}),
    };
  }
  if (kind === "additive") {
    const additive = part("additive");
    const partials = (Array.isArray(additive.partials) ? additive.partials : [])
      .slice(0, 8)
      .map((item: Record<string, unknown>) => [clamp(item?.ratio, 0.25, 16, 1), clamp(item?.level, 0, 1, 0), clamp(item?.decay, 0, 8, 0)] as [number, number, number])
      .filter(([, level]) => level > 0.001)
      .map(([ratio, level, decay]) => (decay > 0 ? [ratio, level, decay] : [ratio, level]) as [number, number, number?]);
    if (!partials.length) partials.push([1, 1]);
    return { kind: "additive", partials, breath: clamp(additive.breath, 0, 0.15, 0) || undefined, ...(tremolo ? { tremolo } : {}), ...(vibrato ? { vibrato } : {}) };
  }
  if (kind === "pluck") {
    const pluck = part("pluck");
    return { kind: "pluck", brightness: clamp(pluck.brightness, 0.2, 1, 0.7), decay: clamp(pluck.decay, 0.3, 8, 2.5), body: clamp(pluck.body, 500, 9000, 4000) };
  }
  if (kind === "formant") {
    const formant = part("formant");
    const vowel = formant.vowel === "o" || formant.vowel === "u" ? formant.vowel : "a";
    return { kind: "formant", vowel, breath: clamp(formant.breath, 0, 0.15, 0.02), ...(vibrato ? { vibrato } : {}) };
  }
  return null;
}

/** A stable id from the sound itself, so the same design always has the same id (and render cache key). */
function idFor(def: Omit<InstrumentDef, "id">) {
  const source = JSON.stringify([def.label, def.range, def.env, def.engine]);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i += 1) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619) >>> 0;
  return `${CUSTOM_PREFIX}${hash.toString(36)}`;
}

/** Sets the level so a designed sound is about as loud as a typical built-in instrument. */
function levelFor(def: InstrumentDef) {
  const pitch = Math.round((def.range[0] + def.range[1]) / 2);
  registerInstrument({ ...def, level: 1 });
  const data = renderMidi({ instrument: def.id, notes: [{ pitch, start: 0, length: 1, velocity: 100 }, { pitch: pitch + 7, start: 1, length: 1, velocity: 100 }] }, 120, 1.2);
  let sum = 0;
  for (const value of data) sum += value * value;
  const rms = Math.sqrt(sum / data.length);
  return rms > 1e-6 ? clamp(TARGET_RMS / rms, 0.01, 3, 0.3) : 0.3;
}

/** Turns the model's answer into a choice of instrument, or null if it can't be used. */
export function parseDesign(answer: string, request: string): DesignResult | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer);
  } catch {
    return null;
  }
  const asked = text(request, MAX_NAME);
  const existing = choices().find((def) => def.id === raw.existing);
  if (raw.choice === "existing" && existing) return { kind: "existing", id: existing.id, request: asked };
  const engine = engineFrom(raw);
  if (!engine) return existing ? { kind: "existing", id: existing.id, request: asked } : null;
  const low = Math.round(clamp(raw.low, 24, 96, 48));
  const high = Math.round(clamp(raw.high, low + 12, 108, low + 36));
  const env: Envelope = { attack: clamp(raw.attack, 0.001, 2, 0.005), decay: clamp(raw.decay, 0.05, 6, 1), sustain: clamp(raw.sustain, 0, 1, 0.8), release: clamp(raw.release, 0.02, 3, 0.2) };
  const category = MELODIC_CATEGORIES.includes(raw.category as Category) ? (raw.category as Category) : "Synths";
  const label = text(raw.label, 40) || asked || "My instrument";
  const draft = { label, category, words: `${label} (${asked || label})`, range: [low, high] as [number, number], env, level: 1, engine };
  const def: InstrumentDef = { id: idFor(draft), ...draft };
  const instrument: CustomInstrument = { ...def, level: levelFor(def), custom: true, request: asked };
  registerInstrument(instrument);
  return { kind: "custom", instrument };
}

/**
 * Checks a custom instrument from a saved project or a request (it may have been edited by hand or
 * sent by anyone): rebuilds it field by field within the same limits, and gives null if unusable.
 */
export function sanitizeCustom(value: unknown): CustomInstrument | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = text(raw.id, 40);
  if (!id.startsWith(CUSTOM_PREFIX) || !/^[\w-]+$/.test(id)) return null;
  const engine = raw.engine as Record<string, unknown> | undefined;
  if (!engine || !DESIGNABLE.includes(engine.kind as (typeof DESIGNABLE)[number])) return null;
  // Rebuild the engine through the same limits as a fresh design.
  const flat: Record<string, unknown> = { engine: engine.kind };
  const vibrato = engine.vibrato as Record<string, unknown> | undefined;
  const tremolo = engine.tremolo as Record<string, unknown> | undefined;
  Object.assign(flat, { vibratoRate: vibrato?.rate, vibratoDepth: vibrato?.depth, tremoloRate: tremolo?.rate, tremoloDepth: tremolo?.depth });
  if (engine.kind === "fm") flat.fm = engine;
  if (engine.kind === "sub") {
    const detune = Array.isArray(engine.detune) ? (engine.detune as unknown[]).map(Number).filter(Number.isFinite) : [0];
    const filter = (engine.filter ?? {}) as Record<string, unknown>;
    flat.sub = { wave: engine.wave, voices: detune.length, spread: detune.length > 1 ? (Math.max(...detune) - Math.min(...detune)) / 2 : 0, cutoff: filter.cutoff, filterEnv: filter.env, filterDecay: filter.decay, resonance: filter.q, subLevel: engine.sub, noise: engine.noise, drive: engine.drive };
  }
  if (engine.kind === "additive") flat.additive = { partials: Array.isArray(engine.partials) ? (engine.partials as unknown[][]).map((item) => ({ ratio: item?.[0], level: item?.[1], decay: item?.[2] ?? 0 })) : [], breath: engine.breath };
  if (engine.kind === "pluck") flat.pluck = engine;
  if (engine.kind === "formant") flat.formant = engine;
  const rebuilt = engineFrom(flat);
  if (!rebuilt) return null;
  const range = Array.isArray(raw.range) ? raw.range : [];
  const low = Math.round(clamp(range[0], 24, 96, 48));
  const env = (raw.env ?? {}) as Record<string, unknown>;
  const label = text(raw.label, 40) || "My instrument";
  return {
    id,
    label,
    category: MELODIC_CATEGORIES.includes(raw.category as Category) ? (raw.category as Category) : "Synths",
    words: text(raw.words, 120) || label,
    range: [low, Math.round(clamp(range[1], low + 12, 108, low + 36))],
    env: { attack: clamp(env.attack, 0.001, 2, 0.005), decay: clamp(env.decay, 0.05, 6, 1), sustain: clamp(env.sustain, 0, 1, 0.8), release: clamp(env.release, 0.02, 3, 0.2) },
    level: clamp(raw.level, 0.01, 3, 0.3),
    engine: rebuilt,
    custom: true,
    request: text(raw.request, MAX_NAME),
  };
}

/** Makes a project's custom instruments playable (and named) on this page. Cheap to call often. */
export function registerCustomInstruments(list: readonly CustomInstrument[] | undefined) {
  for (const item of list ?? []) registerInstrument(item);
}

export const cleanRequest = (value: unknown) => text(value, MAX_NAME);
