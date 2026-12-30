/** Messages for the note-detection worker, and the clean-up applied to what it finds. Pure functions. */
import type { Note } from "./model";

export type TranscribeMode = "melody" | "bass" | "chords";
export type RawNote = { start: number; duration: number; pitch: number; amplitude: number };

/** "auto": the graphics card (WebGL) when it works, else the processor. "cpu": the processor only. */
export type TranscribeBackend = "auto" | "cpu";
export type TranscribeRequest = { id: number; samples: Float32Array; mode: TranscribeMode; backend?: TranscribeBackend };

/** Whether a failure looks like the graphics card giving out (then the processor is tried). */
export function isGpuFailure(message: string): boolean {
  return !message || /webgl|context (was )?lost|shader|texture|gpu|backend|stopped responding|stopped unexpectedly/i.test(message);
}
export type TranscribeMessage =
  | { type: "status"; id: number; text: string }
  | { type: "progress"; id: number; percent: number }
  | { type: "done"; id: number; notes: RawNote[] }
  | { type: "error"; id: number; message: string };

export const TRANSCRIBE_RATE = 22050;
export const MAX_TRANSCRIBE_SECONDS = 600;

/** Guesses what to listen for from a track or clip name: a bass line, a single melody, or chords. */
export function modeFor(name: string): TranscribeMode {
  const n = name.toLowerCase();
  if (/bass/.test(n)) return "bass";
  if (/vocal|vox|voice|hum|sing|whistle|take|melody|lead|flute|sax|trumpet/.test(n)) return "melody";
  return "chords";
}

/**
 * Detected notes (seconds) → clip notes (beats): drops faint blips, keeps one note at a time for
 * melodies and bass lines, and lines starts up with a 1/16 grid when `quantize` is on.
 */
export function toClipNotes(raw: RawNote[], tempo: number, mode: TranscribeMode, quantize = true): Note[] {
  const beat = 60 / tempo;
  const grid = 0.25;
  let notes = raw
    .filter((note) => note.duration >= 0.05 && note.amplitude >= 0.12 && note.pitch >= 21 && note.pitch <= 108)
    .map((note) => {
      let start = note.start / beat;
      let length = note.duration / beat;
      if (quantize) {
        const end = start + length;
        start = Math.round(start / grid) * grid;
        length = Math.max(grid, Math.round((end - start) / grid) * grid);
      }
      return { pitch: Math.round(note.pitch), start: +Math.max(0, start).toFixed(4), length: +Math.max(0.05, length).toFixed(4), velocity: Math.round(Math.min(127, 45 + note.amplitude * 82)) };
    })
    .sort((a, b) => a.start - b.start || b.velocity - a.velocity);
  if (mode !== "chords") {
    // One note at a time: of notes starting together keep the loudest, and end each note where the next starts.
    const mono: Note[] = [];
    for (const note of notes) {
      const last = mono[mono.length - 1];
      if (last && Math.abs(last.start - note.start) < 1e-6) continue;
      // An octave "ghost" of a note that is still sounding, and no louder, is an overtone: skip it.
      if (last && Math.abs(note.pitch - last.pitch) === 12 && last.start + last.length > note.start + 0.1 && note.velocity <= last.velocity) continue;
      if (last && last.start + last.length > note.start) last.length = +Math.max(0.05, note.start - last.start).toFixed(4);
      mono.push({ ...note });
    }
    notes = mono;
  } else {
    const seen = new Set<string>();
    notes = notes.filter((note) => {
      const key = `${note.pitch}@${note.start}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  return notes;
}
