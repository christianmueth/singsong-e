/**
 * A sketch made on the public try page (before signing in), handed to the timeline after sign-in.
 * The page keeps it in localStorage; the timeline opens it as a new project, so nothing the person
 * already has is changed.
 */
import { SKETCH_BARS, STYLE_MAX, sanitizeNotes } from "./generate";
import { isInstrument } from "./instruments";
import { createMidiClip, instrumentLabel } from "./midi";
import { addClip, barLength, createProject, setTempo, updateTrack, type InstrumentId, type Note, type Project, type SketchInfo } from "./model";
import { ROLE_MIX } from "./production";
import { ROLE_ORDER, type Role } from "./theory";

export const TRY_STORAGE_KEY = "singsong-try-sketch";
/** A saved sketch older than this is ignored (someone else may be using the browser by then). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type TrySketch = {
  plan: SketchInfo["plan"];
  parts: { role: Role; instrument: InstrumentId; notes: Note[] }[];
};

const ROLE_NAMES: Record<Role, string> = { drums: "Drums", bass: "Bass", chords: "Chords", melody: "Melody" };
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/** Checks a sketch from the server or from storage; anything malformed gives null. */
export function parseTrySketch(value: unknown): TrySketch | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { plan?: Record<string, unknown>; parts?: unknown };
  const plan = raw.plan;
  if (!plan || !Array.isArray(raw.parts)) return null;
  const tempo = Number(plan.tempo);
  const chords = Array.isArray(plan.chords) ? plan.chords.filter((chord): chord is string => typeof chord === "string").slice(0, SKETCH_BARS).map((chord) => chord.slice(0, 12)) : [];
  if (!Number.isFinite(tempo) || tempo < 40 || tempo > 240) return null;
  const beatsPerBar = plan.beatsPerBar === 3 ? 3 : 4;
  const parts: TrySketch["parts"] = [];
  for (const item of raw.parts as Record<string, unknown>[]) {
    const role = item?.role as Role;
    if (!ROLE_ORDER.includes(role) || !isInstrument(item.instrument) || parts.some((part) => part.role === role)) continue;
    // Kept off the grid: the notes were already humanized (played feel) on the server.
    const notes = sanitizeNotes(item.notes, { prompt: "", instrument: item.instrument, tempo, beatsPerBar, bars: SKETCH_BARS }, false);
    if (notes.length) parts.push({ role, instrument: item.instrument, notes });
  }
  if (!parts.length) return null;
  parts.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  const style = text(plan.style, STYLE_MAX);
  const prompt = text(plan.prompt, 300);
  return { plan: { title: text(plan.title, 80) || "My sketch", tempo: Math.round(tempo), beatsPerBar, key: text(plan.key, 24), chords, feel: text(plan.feel, 300), ...(style ? { style } : {}), ...(prompt ? { prompt } : {}) }, parts };
}

/** A new project holding the sketch: one track per part, ready for "Make it a full song". */
export function projectFromSketch(sketch: TrySketch): Project {
  let project = setTempo({ ...createProject(), beatsPerBar: sketch.plan.beatsPerBar ?? 4 }, sketch.plan.tempo);
  const duration = SKETCH_BARS * barLength(project);
  const parts: SketchInfo["parts"] = [];
  const clipIds: string[] = [];
  sketch.parts.forEach((part, index) => {
    const trackId = project.tracks[index].id;
    const clip = { ...createMidiClip(trackId, 0, duration, part.instrument), name: `${instrumentLabel(part.instrument)} (AI)`, midi: { instrument: part.instrument, notes: part.notes } };
    project = updateTrack(addClip(project, clip), trackId, { name: ROLE_NAMES[part.role], ...ROLE_MIX[part.role] });
    parts.push({ role: part.role, instrument: part.instrument, trackId, notes: part.notes });
    clipIds.push(clip.id);
  });
  return { ...project, sketch: { plan: sketch.plan, startBar: 1, parts, clipIds } };
}

export function saveTrySketch(sketch: TrySketch) {
  try {
    localStorage.setItem(TRY_STORAGE_KEY, JSON.stringify({ at: Date.now(), sketch }));
  } catch {
    // Storage full or blocked: the sketch just won't carry over.
  }
}

/** Takes the waiting sketch out of storage (once), if there is a recent one. */
export function takeTrySketch(): TrySketch | null {
  try {
    const stored = localStorage.getItem(TRY_STORAGE_KEY);
    if (!stored) return null;
    localStorage.removeItem(TRY_STORAGE_KEY);
    const parsed = JSON.parse(stored) as { at?: number; sketch?: unknown };
    if (typeof parsed.at !== "number" || Date.now() - parsed.at > MAX_AGE_MS) return null;
    return parseTrySketch(parsed.sketch);
  } catch {
    return null;
  }
}
