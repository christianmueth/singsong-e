/** MIDI clips: the built-in instruments, creating clips and editing notes. Pure functions. */
import { clipEnd, newId, type Clip, type InstrumentId, type MidiData, type Note, type Project } from "./model";
import { DRUM_NAMES } from "./synth";

export const INSTRUMENTS: { id: InstrumentId; label: string }[] = [
  { id: "keys", label: "Piano" },
  { id: "bass", label: "Bass" },
  { id: "lead", label: "Synth lead" },
  { id: "pad", label: "Pad" },
  { id: "drums", label: "Drums" },
];

export const instrumentLabel = (id: InstrumentId) => INSTRUMENTS.find((item) => item.id === id)?.label ?? "MIDI";

/** Rows of the piano roll, top to bottom. */
export function rowsFor(instrument: InstrumentId): number[] {
  // Cymbals at the top, then toms, then snare and kick at the bottom.
  if (instrument === "drums") return [49, 51, 46, 42, 50, 47, 43, 39, 38, 37, 36];
  return Array.from({ length: 96 - 24 + 1 }, (_, index) => 96 - index);
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
export const pitchName = (pitch: number) => `${NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;
export const rowLabel = (instrument: InstrumentId, pitch: number) => (instrument === "drums" ? DRUM_NAMES[pitch] ?? pitchName(pitch) : pitchName(pitch));

/** A new, empty MIDI clip. */
export function createMidiClip(trackId: string, start: number, duration: number, instrument: InstrumentId = "keys"): Clip {
  return { id: newId("clip"), trackId, bufferId: "", name: instrumentLabel(instrument), start, offset: 0, duration, fadeIn: 0, fadeOut: 0, midi: { instrument, notes: [] } };
}

/** The first track free for [start, start + duration), trying `preferred` first. */
export function freeTrackAt(project: Project, start: number, duration: number, preferred?: string) {
  const end = start + duration;
  const free = (trackId: string) => project.clips.filter((clip) => clip.trackId === trackId).every((clip) => clipEnd(clip) <= start + 1e-6 || clip.start >= end - 1e-6);
  const order = [preferred, ...project.tracks.map((track) => track.id)].filter((id): id is string => Boolean(id));
  return order.find(free) ?? null;
}

/** Rounds down to the grid. */
export const snapDown = (beats: number, grid: number) => Math.max(0, Math.floor(beats / grid + 1e-6) * grid);
export const snapRound = (beats: number, grid: number) => Math.round(beats / grid) * grid;

export function addNote(midi: MidiData, note: Note): MidiData {
  return { ...midi, notes: [...midi.notes, note] };
}

export function replaceNote(midi: MidiData, index: number, note: Note): MidiData {
  return { ...midi, notes: midi.notes.map((item, i) => (i === index ? note : item)) };
}

export function removeNote(midi: MidiData, index: number): MidiData {
  return { ...midi, notes: midi.notes.filter((_, i) => i !== index) };
}

/** Index of the note under a beat and pitch, preferring the one that started latest. */
export function noteAt(midi: MidiData, beat: number, pitch: number) {
  let found = -1;
  midi.notes.forEach((note, index) => {
    if (note.pitch === pitch && beat >= note.start && beat < note.start + note.length && (found < 0 || note.start >= midi.notes[found].start)) found = index;
  });
  return found;
}

/** A short key for caching a clip's rendered sound. */
export function renderKey(clip: Clip, tempo: number) {
  const midi = clip.midi;
  if (!midi) return "";
  const length = Math.ceil((clip.offset + clip.duration) * 100);
  let hash = 2166136261;
  const text = `${midi.instrument}|${tempo}|${length}|${midi.notes.map((n) => `${n.pitch},${n.start},${n.length},${n.velocity}`).join(";")}`;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${midi.instrument}-${tempo}-${length}-${midi.notes.length}-${(hash >>> 0).toString(36)}`;
}
