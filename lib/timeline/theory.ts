/**
 * Small music-theory helpers for AI parts: reading keys and chord names, nudging notes that clash
 * with the key, swing, and the role an instrument plays in a song. Pure functions.
 */
import { getInstrument, isDrumKit } from "./instruments";
import type { InstrumentId, Note } from "./model";

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

const pc = (n: number) => ((n % 12) + 12) % 12;

/** Reads a note name at the start of text ("F#", "Bb", "c"); returns the pitch class and its length. */
function readRoot(text: string): { root: number; length: number } | null {
  const match = /^([A-Ga-g])([#♯b♭]?)/.exec(text);
  if (!match) return null;
  let root = LETTERS[match[1].toUpperCase()];
  if (match[2] === "#" || match[2] === "♯") root += 1;
  if (match[2] === "b" || match[2] === "♭") root -= 1;
  return { root: pc(root), length: match[0].length };
}

export type Key = { tonic: number; mode: "major" | "minor" };

/** "A minor", "F# maj", "Bbm", "C" → a key; null if it can't be read. */
export function parseKey(text: string | undefined): Key | null {
  if (!text) return null;
  const trimmed = text.trim();
  const root = readRoot(trimmed);
  if (!root) return null;
  const rest = trimmed.slice(root.length).trim().toLowerCase();
  const minor = /^(m(?!aj)|min|minor|aeolian|dorian|phrygian)/.test(rest);
  return { tonic: root.root, mode: minor ? "minor" : "major" };
}

/** Pitch classes of a chord name such as "Am7", "F/C", "Gsus4" or "Bdim"; empty for "N.C." or unknown text. */
export function chordTones(name: string | undefined): number[] {
  if (!name) return [];
  const [main, bass] = name.trim().split("/");
  const root = readRoot(main);
  if (!root) return [];
  const q = main.slice(root.length);
  let tones: number[];
  if (/^(dim|°|o(?!\w))/.test(q)) tones = [0, 3, 6];
  else if (/^(aug|\+)/.test(q)) tones = [0, 4, 8];
  else if (/^sus2/.test(q)) tones = [0, 2, 7];
  else if (/^sus/.test(q)) tones = [0, 5, 7];
  else if (/^(m(?!aj)|min|-)/.test(q)) tones = [0, 3, 7];
  else tones = [0, 4, 7];
  if (/maj7|M7|Δ/.test(q)) tones.push(11);
  else if (/7|9|11|13/.test(q)) tones.push(10);
  if (/6/.test(q)) tones.push(9);
  if (/9|add2/.test(q)) tones.push(2);
  const out = tones.map((t) => pc(root.root + t));
  const bassRoot = bass ? readRoot(bass.trim()) : null;
  if (bassRoot) out.push(bassRoot.root);
  return [...new Set(out)];
}

export const scaleOf = (key: Key) => (key.mode === "major" ? MAJOR : MINOR).map((step) => pc(key.tonic + step));

/**
 * Moves notes that clash with the key by a semitone, to the nearest chord tone or scale note.
 * Notes that belong to that bar's chord are always kept (so borrowed chords still work), and so are
 * short off-beat notes, which are usually deliberate passing tones.
 */
export function fitToKey(notes: Note[], key: Key | null, chords: string[] | undefined, beatsPerBar: number): Note[] {
  if (!key) return notes;
  const scale = new Set(scaleOf(key));
  const seen = new Set<string>();
  const out: Note[] = [];
  for (const note of notes) {
    const chord = chords?.length ? chordTones(chords[Math.floor(note.start / beatsPerBar) % chords.length]) : [];
    const allowed = new Set([...scale, ...chord]);
    let pitch = note.pitch;
    const passing = note.length < 0.2 && Math.abs(note.start * 2 - Math.round(note.start * 2)) > 1e-6;
    if (!allowed.has(pc(pitch)) && !passing) {
      const down = pitch - 1;
      const up = pitch + 1;
      const score = (p: number) => (chord.includes(pc(p)) ? 2 : allowed.has(pc(p)) ? 1 : 0);
      pitch = score(up) > score(down) ? up : down;
    }
    const id = `${pitch}@${note.start}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(pitch === note.pitch ? note : { ...note, pitch });
  }
  return out;
}

/**
 * Swing: off-beat eighths move later, toward a triplet feel (amount 0-1; 1 = full triplet swing).
 * Sixteenth-note parts swing their off-beat sixteenths instead.
 */
export function applySwing(notes: Note[], amount = 0.6): Note[] {
  // Played (humanized) parts sit a few milliseconds off the grid, so "on the grid" allows a little.
  const onGrid = (value: number, step: number) => Math.abs(value / step - Math.round(value / step)) * step < 0.04;
  const sixteenths = notes.some((note) => onGrid(note.start, 0.25) && !onGrid(note.start, 0.5));
  const step = sixteenths ? 0.25 : 0.5;
  const shift = (step * 2 * (2 / 3) - step) * amount;
  return notes.map((note) => {
    const offBeat = onGrid(note.start, step) && !onGrid(note.start, step * 2);
    if (!offBeat) return note;
    return { ...note, start: +(note.start + shift).toFixed(4), length: +Math.max(0.05, note.length - shift).toFixed(4) };
  });
}

export type Role = "drums" | "bass" | "chords" | "melody";
export const ROLE_ORDER: Role[] = ["drums", "bass", "chords", "melody"];

const MELODIC = new Set([
  "lead", "squarelead", "sinelead", "chip", "bellsynth", "pluck", "flute", "violin", "trumpet", "sax", "clarinet", "oboe",
  "musicbox", "glockenspiel", "kalimba", "steeldrum", "vibraphone", "marimba", "banjo", "koto", "overdrive",
]);

/** The job an instrument usually does in a song. */
export function roleOf(instrument: InstrumentId): Role {
  if (isDrumKit(instrument)) return "drums";
  if (getInstrument(instrument).category === "Bass") return "bass";
  return MELODIC.has(instrument) ? "melody" : "chords";
}

/** A role guessed from a track name, for audio tracks such as split stems ("Vocals", "Drums"). */
export function roleFromName(name: string): Role | null {
  const n = name.toLowerCase();
  if (/drum|beat|perc/.test(n)) return "drums";
  if (/bass/.test(n)) return "bass";
  if (/vocal|vox|lead|melody|sing/.test(n)) return "melody";
  if (/chord|piano|keys|guitar|pad|string|other/.test(n)) return "chords";
  return null;
}

const ROLE_WORDS: Record<Role, string> = { drums: "drums", bass: "bass", chords: "chords", melody: "a melody" };
const ROLE_PROMPTS: Record<Role, string> = {
  drums: "A drum beat that suits the song",
  bass: "A bassline that locks to the drums and follows the chords",
  chords: "Chords that fit the song, with a rhythm that sits well with the drums",
  melody: "A catchy melody that leaves space and fits the chords",
};

/** "You have drums and bass. Add chords?": the next part to suggest, from the roles already present. */
export function nextStep(present: Set<Role>): { text: string; prompt: string; role: Role } | null {
  const missing = ROLE_ORDER.find((role) => !present.has(role));
  if (!missing) return null;
  const have = ROLE_ORDER.filter((role) => present.has(role)).map((role) => ROLE_WORDS[role]);
  const list = have.length > 1 ? `${have.slice(0, -1).join(", ")} and ${have[have.length - 1]}` : have[0];
  const add = ROLE_WORDS[missing];
  return { text: have.length ? `You have ${list}. Add ${add}?` : `Start with ${add}?`, prompt: ROLE_PROMPTS[missing], role: missing };
}

/**
 * Makes a chord part sound like chords. Some models write a "chord part" as one note per chord;
 * when most of the part is single notes, each lone note gets the rest of its bar's chord stacked
 * above it (3 or 4 notes in close position, inside the range). A part that already has chords is
 * returned unchanged.
 */
export function fillChordVoicings(notes: Note[], chords: string[] | undefined, beatsPerBar: number, range: [number, number]): Note[] {
  if (!notes.length || !chords?.length) return notes;
  const groups = new Map<number, Note[]>();
  for (const note of notes) {
    const key = Math.round(note.start * 1000);
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  const stacked = [...groups.values()].filter((group) => group.length >= 3).length;
  if (stacked >= groups.size / 2) return notes;
  const out: Note[] = [];
  for (const group of groups.values()) {
    out.push(...group);
    if (group.length >= 3) continue;
    const tones = chordTones(chords[Math.floor(group[0].start / beatsPerBar) % chords.length]);
    if (tones.length < 3) continue;
    const lowest = group.reduce((low, note) => (note.pitch < low.pitch ? note : low));
    const present = new Set(group.map((note) => pc(note.pitch)));
    // Close position above the lowest note; if that runs past the top of the range, build down from an octave lower.
    let anchor = lowest.pitch;
    if (anchor + 12 > range[1]) anchor -= 12;
    const wanted = tones.slice(0, 4).filter((tone) => !present.has(tone));
    for (const tone of wanted) {
      if (present.size >= 4) break;
      const pitch = anchor + ((tone - pc(anchor) + 12) % 12 || 12);
      if (pitch < range[0] || pitch > range[1]) continue;
      out.push({ pitch, start: lowest.start, length: lowest.length, velocity: Math.max(1, Math.round(lowest.velocity * 0.9)) });
      present.add(tone);
    }
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
