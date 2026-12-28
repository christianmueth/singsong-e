/**
 * Makes AI-written parts feel played rather than programmed. A session player is never exactly on
 * the grid and never hits every note equally hard; that small variation is much of the difference
 * between a demo that sounds like a toy and one that sounds like musicians. Deterministic (seeded),
 * so the same answer always humanizes the same way.
 *
 * - Timing: notes land a few milliseconds late, never early (so a note never slips into the bar
 *   before), drums tighter than other parts.
 * - Chords: notes that start together are spread upward by a few milliseconds, like a pianist's hand
 *   or a guitar strum.
 * - Dynamics: if the part came back flat (all notes about as loud), beats get natural accents; and
 *   every note gets a little variation.
 */
import type { Note } from "./model";

type Options = { tempo: number; beatsPerBar: number; drums: boolean; seed?: number };

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HATS = new Set([42, 44, 46, 51, 54, 70]);

export function humanize(notes: Note[], { tempo, beatsPerBar, drums, seed = 1 }: Options): Note[] {
  if (!notes.length) return notes;
  const rand = random(seed + notes.length * 7919);
  const beatSeconds = 60 / Math.max(30, tempo);
  const toBeats = (ms: number) => ms / 1000 / beatSeconds;
  const velocities = notes.map((note) => note.velocity);
  const flat = Math.max(...velocities) - Math.min(...velocities) < 14;
  const groups = new Map<number, Note[]>();
  for (const note of notes) {
    const key = Math.round(note.start * 1000);
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  const out: Note[] = [];
  for (const group of groups.values()) {
    const start = group[0].start;
    // Lateness shared by the whole chord, then a small spread from the lowest note up.
    const late = toBeats((drums ? 4 : 9) * rand());
    const sorted = [...group].sort((a, b) => a.pitch - b.pitch);
    sorted.forEach((note, index) => {
      const spread = drums ? 0 : toBeats(index * (3 + 3 * rand()));
      const shift = late + spread;
      let velocity = note.velocity;
      if (flat) {
        const inBar = start - Math.floor(start / beatsPerBar + 1e-6) * beatsPerBar;
        const onBeat = Math.abs(inBar - Math.round(inBar)) < 0.02;
        const accent = !onBeat ? (Math.abs(inBar * 2 - Math.round(inBar * 2)) < 0.04 ? -8 : -14) : Math.round(inBar) === 0 ? 10 : 2;
        velocity += drums && HATS.has(note.pitch) ? accent * 1.4 : accent;
      }
      velocity += (rand() - 0.5) * (drums && HATS.has(note.pitch) ? 18 : 10);
      out.push({
        pitch: note.pitch,
        start: +(start + shift).toFixed(4),
        length: +Math.max(0.03, note.length - shift).toFixed(4),
        velocity: Math.max(1, Math.min(127, Math.round(velocity))),
      });
    });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
