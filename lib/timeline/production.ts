/**
 * The producer's layer on top of the AI parts: how each part is mixed, and the arrangement moves
 * that make a song feel like a record (a string pad that swells in the choruses, a drum fill into
 * each chorus, a crash on the downbeat, quieter verses and a bigger last chorus). Pure functions.
 */
import type { Note } from "./model";
import { chordTones } from "./theory";

export type MixRole = "drums" | "bass" | "chords" | "melody" | "vocal" | "pad";

/** How a producer would start the mix: a sound preset, a level and a place in the stereo field. */
export const ROLE_MIX: Record<MixRole, { effect: string; volume: number; pan: number }> = {
  drums: { effect: "punchy", volume: 0.9, pan: 0 },
  bass: { effect: "warm", volume: 0.85, pan: 0 },
  chords: { effect: "warm", volume: 0.72, pan: -0.22 },
  melody: { effect: "spacious", volume: 0.72, pan: 0.2 },
  vocal: { effect: "spacious", volume: 0.95, pan: 0 },
  pad: { effect: "spacious", volume: 0.5, pan: 0.12 },
};

/**
 * A sustained pad (for strings) from chord names, one chord per bar: three or four notes between
 * F3 and F5, each chord voiced as close as it can be to the one before so the parts move smoothly,
 * and notes that carry over to the next chord held instead of played again.
 */
export function padNotes(chords: string[], bars: number, beatsPerBar: number, velocity = 72): Note[] {
  const low = 53;
  const high = 77;
  let previous: number[] = [];
  const held = new Map<number, Note>();
  const out: Note[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const tones = chordTones(chords[bar % Math.max(1, chords.length)]);
    if (!tones.length) {
      held.clear();
      previous = [];
      continue;
    }
    // Every pitch of the chord in range; the voicing nearest the last one (or centred on A4 to start).
    const options = Array.from({ length: high - low + 1 }, (_, index) => low + index).filter((pitch) => tones.includes(pitch % 12));
    const targets = previous.length ? previous : [60, 64, 67, 71].slice(0, Math.min(4, tones.length));
    const voicing = new Set<number>();
    for (const target of targets) {
      const nearest = options.filter((pitch) => !voicing.has(pitch)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
      if (nearest !== undefined) voicing.add(nearest);
    }
    // Every chord tone is in the voicing at least once: a missing one takes the place of a doubled
    // note (the one nearest to it), so a four-note chord moving to a triad keeps the whole triad.
    for (const tone of tones.slice(0, 4)) {
      if ([...voicing].some((pitch) => pitch % 12 === tone)) continue;
      const doubled = [...voicing].filter((pitch) => [...voicing].filter((other) => other % 12 === pitch % 12).length > 1);
      const anchor = doubled.length ? doubled : [65];
      let best: { pitch: number; replace?: number; distance: number } | undefined;
      for (const pitch of options.filter((item) => item % 12 === tone && !voicing.has(item))) {
        for (const replace of anchor) {
          const distance = Math.abs(pitch - replace);
          if (!best || distance < best.distance) best = { pitch, replace: doubled.length ? replace : undefined, distance };
        }
      }
      if (!best) continue;
      if (best.replace !== undefined) voicing.delete(best.replace);
      voicing.add(best.pitch);
    }
    const pitches = [...voicing].sort((a, b) => a - b).slice(0, 4);
    const start = bar * beatsPerBar;
    for (const pitch of [...held.keys()]) if (!pitches.includes(pitch)) held.delete(pitch);
    for (const pitch of pitches) {
      const carried = held.get(pitch);
      if (carried) {
        carried.length = +(start + beatsPerBar - carried.start).toFixed(4);
        continue;
      }
      const note = { pitch, start, length: beatsPerBar, velocity };
      out.push(note);
      held.set(pitch, note);
    }
    previous = pitches;
  }
  return out.map((note) => ({ ...note, length: +Math.max(0.1, note.length - 0.02).toFixed(4) }));
}

/** A one-bar drum fill to end a section: snare and toms building, the last beat louder. */
export function drumFill(beatsPerBar: number, barStart: number): Note[] {
  const fillBeats = beatsPerBar === 3 ? 1.5 : 2;
  const from = barStart + beatsPerBar - fillBeats;
  const steps = Math.round(fillBeats / 0.25);
  const voices = [38, 38, 50, 50, 47, 47, 43, 43];
  return Array.from({ length: steps }, (_, index) => ({
    pitch: voices[Math.floor((index / steps) * voices.length)],
    start: +(from + index * 0.25).toFixed(4),
    length: 0.25,
    velocity: Math.round(70 + (index / Math.max(1, steps - 1)) * 45),
  }));
}

/**
 * Ends a drum section with a fill: the groove is kept up to where the fill starts (kick kept too,
 * so it stays grounded), and the fill is played over it.
 */
export function withFill(notes: Note[], beats: number, beatsPerBar: number): Note[] {
  const barStart = beats - beatsPerBar;
  const fill = drumFill(beatsPerBar, barStart);
  const fillStart = fill[0]?.start ?? beats;
  return [...notes.filter((note) => note.start < fillStart - 1e-3 || note.pitch === 36), ...fill].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** A crash (and kick) on the first beat, as a chorus or the last section lands. */
export function withCrash(notes: Note[]): Note[] {
  const extra: Note[] = [{ pitch: 49, start: 0, length: 1, velocity: 112 }];
  if (!notes.some((note) => note.pitch === 36 && note.start < 0.05)) extra.push({ pitch: 36, start: 0, length: 0.25, velocity: 110 });
  return [...extra, ...notes.filter((note) => !(note.pitch === 49 && note.start < 0.05))].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Scales a part's loudness for its section (verses sit back, the last chorus is biggest). */
export function withDynamics(notes: Note[], scale: number): Note[] {
  if (scale === 1) return notes;
  return notes.map((note) => ({ ...note, velocity: Math.max(1, Math.min(127, Math.round(note.velocity * scale))) }));
}
