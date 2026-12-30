/**
 * The multitrack timeline's data: tracks, clips placed on them, tempo, loop and snap.
 * Everything here is plain data and pure functions, so edits are easy to undo and to test.
 * Times are in seconds on the timeline; a clip plays `duration` seconds of its buffer from `offset`.
 * A MIDI clip has notes instead of recorded audio; its sound is synthesized from them.
 */
import type { CustomInstrument } from "./custom-instruments";
import type { SongForm } from "./arrange";

/** An instrument from instruments.ts, such as "piano", "fingerbass" or "drums808". */
export type InstrumentId = string;

/** A note in a MIDI clip. Times are in beats from the start of the clip's content. */
export type Note = { pitch: number; start: number; length: number; velocity: number };

export type MidiData = { instrument: InstrumentId; notes: Note[] };

export type Clip = {
  id: string;
  trackId: string;
  bufferId: string;
  name: string;
  /** Where the clip starts on the timeline, in seconds. */
  start: number;
  /** Where in the audio buffer the clip starts playing, in seconds. */
  offset: number;
  duration: number;
  fadeIn: number;
  fadeOut: number;
  /** Present on MIDI clips; `bufferId` is then unused. */
  midi?: MidiData;
};

export type Track = {
  id: string;
  name: string;
  color: string;
  /** 0 to 1.5, where 1 is unity gain. */
  volume: number;
  /** -1 (left) to 1 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** Sound preset from effects.ts ("warm", "spacious" and so on); none means dry. */
  effect?: string;
};

export type Project = {
  tempo: number;
  beatsPerBar: number;
  tracks: Track[];
  clips: Clip[];
  loop: { enabled: boolean; start: number; end: number };
  snap: boolean;
  /** The last "Start a song" sketch, kept so it can be grown into a full song (also after a reload). */
  sketch?: SketchInfo;
  /** Lyrics written for the song, as plain text. */
  lyrics?: string;
  /** Instruments designed from a description (custom-instruments.ts), saved so they play anywhere. */
  customInstruments?: CustomInstrument[];
};

export type SketchInfo = {
  /** `style`: the style sheet the parts follow; `prompt`: the person's own description of the song. */
  plan: { title: string; tempo: number; key: string; chords: string[]; feel: string; beatsPerBar?: number; style?: string; prompt?: string };
  startBar: number;
  /** The four sketch parts as written, with the track each went on. */
  parts: { role: "drums" | "bass" | "chords" | "melody"; instrument: InstrumentId; trackId: string; notes: Note[] }[];
  /** Clips that belong to the sketch, or to the full song made from it. */
  clipIds: string[];
  full?: "instrumental" | "vocals";
  /** The full song's section lengths, as the arrangement chose them for the genre. */
  form?: SongForm;
  /**
   * Set once the song is produced: the finished audio replaces the written parts, whose tracks are
   * removed (Undo brings them back). `instruments` keeps what the parts played, for producing again.
   */
  produced?: { clipId: string; instruments: string[] };
};

/** Tracks in a new project, and the most a project can have. */
export const TRACK_COUNT = 8;
export const MAX_TRACKS = 16;
export const MIN_CLIP = 0.05;
const COLORS = ["#3dff63", "#22d3ee", "#a78bfa", "#fbbf24", "#f472b6", "#60a5fa", "#fb923c", "#a3e635", "#f87171", "#34d399", "#c084fc", "#facc15", "#38bdf8", "#fb7185", "#4ade80", "#e879f9"];

function makeTrack(index: number): Track {
  return { id: `track-${index}`, name: `Track ${index}`, color: COLORS[(index - 1) % COLORS.length], volume: 0.8, pan: 0, mute: false, solo: false };
}

let counter = 0;
export function newId(prefix: string) {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export function createProject(): Project {
  return {
    tempo: 120,
    beatsPerBar: 4,
    tracks: Array.from({ length: TRACK_COUNT }, (_, index) => makeTrack(index + 1)),
    clips: [],
    loop: { enabled: false, start: 0, end: 8 },
    snap: true,
  };
}

export function beatLength(project: Pick<Project, "tempo">) {
  return 60 / project.tempo;
}

export function barLength(project: Pick<Project, "tempo" | "beatsPerBar">) {
  return beatLength(project) * project.beatsPerBar;
}

/** Rounds a time to the nearest beat when snap is on. */
export function snapTime(project: Pick<Project, "tempo" | "snap">, time: number, force = false) {
  if (!project.snap && !force) return Math.max(0, time);
  const beat = beatLength(project);
  return Math.max(0, Math.round(time / beat) * beat);
}

export function clipEnd(clip: Clip) {
  return clip.start + clip.duration;
}

/** The end of the last clip, or one bar if the timeline is empty. */
export function projectLength(project: Project) {
  return project.clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0) || barLength(project);
}

/** Tracks you can hear: muted tracks are silent, and if any track is soloed only soloed tracks play. */
export function audibleTrackIds(project: Project) {
  const anySolo = project.tracks.some((track) => track.solo);
  return new Set(project.tracks.filter((track) => !track.mute && (!anySolo || track.solo)).map((track) => track.id));
}

function clampFades(clip: Clip): Clip {
  const fadeIn = Math.min(Math.max(0, clip.fadeIn), clip.duration);
  const fadeOut = Math.min(Math.max(0, clip.fadeOut), clip.duration - fadeIn);
  return { ...clip, fadeIn, fadeOut };
}

function updateClip(project: Project, id: string, change: (clip: Clip) => Clip): Project {
  return { ...project, clips: project.clips.map((clip) => (clip.id === id ? clampFades(change(clip)) : clip)) };
}

export function addClip(project: Project, clip: Clip): Project {
  return { ...project, clips: [...project.clips, clampFades(clip)] };
}

export function deleteClip(project: Project, id: string): Project {
  return { ...project, clips: project.clips.filter((clip) => clip.id !== id) };
}

export function moveClip(project: Project, id: string, start: number, trackId?: string): Project {
  return updateClip(project, id, (clip) => ({ ...clip, start: Math.max(0, start), trackId: trackId ?? clip.trackId }));
}

/** Moves the clip's left edge, keeping the audio where it is on the timeline. */
export function trimStart(project: Project, id: string, newStart: number): Project {
  return updateClip(project, id, (clip) => {
    const end = clipEnd(clip);
    // The left edge can't go before the start of the audio, before 0, or past the right edge.
    const earliest = Math.max(0, clip.start - clip.offset);
    const start = Math.min(Math.max(newStart, earliest), end - MIN_CLIP);
    return { ...clip, start, offset: clip.offset + (start - clip.start), duration: end - start };
  });
}

/** Moves the clip's right edge; it can't run past the end of the audio. */
export function trimEnd(project: Project, id: string, newEnd: number, bufferDuration: number): Project {
  return updateClip(project, id, (clip) => {
    const latest = clip.start + (bufferDuration - clip.offset);
    const end = Math.max(Math.min(newEnd, latest), clip.start + MIN_CLIP);
    return { ...clip, duration: end - clip.start };
  });
}

export function setFades(project: Project, id: string, fades: { fadeIn?: number; fadeOut?: number }): Project {
  return updateClip(project, id, (clip) => ({ ...clip, fadeIn: fades.fadeIn ?? clip.fadeIn, fadeOut: fades.fadeOut ?? clip.fadeOut }));
}

/** Cuts a clip in two at a timeline time. Returns the project unchanged if the time is not inside it. */
export function splitClip(project: Project, id: string, at: number): { project: Project; rightId: string | null } {
  const clip = project.clips.find((item) => item.id === id);
  if (!clip || at <= clip.start + MIN_CLIP || at >= clipEnd(clip) - MIN_CLIP) return { project, rightId: null };
  const leftDuration = at - clip.start;
  const left: Clip = clampFades({ ...clip, duration: leftDuration, fadeOut: 0 });
  const right: Clip = clampFades({ ...clip, id: newId("clip"), start: at, offset: clip.offset + leftDuration, duration: clip.duration - leftDuration, fadeIn: 0 });
  return { project: { ...project, clips: project.clips.flatMap((item) => (item.id === id ? [left, right] : [item])) }, rightId: right.id };
}

/** Replaces a MIDI clip's notes or instrument. */
export function setClipMidi(project: Project, id: string, midi: MidiData, name?: string): Project {
  return { ...project, clips: project.clips.map((clip) => (clip.id === id && clip.midi ? { ...clip, midi, name: name ?? clip.name } : clip)) };
}

/**
 * Changes the tempo. MIDI clips stay on the same bars and beats (their notes are in beats);
 * recorded audio keeps its place in seconds, as in most audio editors.
 */
export function setTempo(project: Project, tempo: number): Project {
  if (tempo === project.tempo) return project;
  const factor = project.tempo / tempo;
  return {
    ...project,
    tempo,
    clips: project.clips.map((clip) =>
      clip.midi ? clampFades({ ...clip, start: clip.start * factor, offset: clip.offset * factor, duration: clip.duration * factor, fadeIn: clip.fadeIn * factor, fadeOut: clip.fadeOut * factor }) : clip,
    ),
  };
}

/** Adds an empty track at the bottom, numbered after the highest "track-N" so ids never repeat. */
export function addTrack(project: Project): Project {
  if (project.tracks.length >= MAX_TRACKS) return project;
  const highest = Math.max(0, ...project.tracks.map((track) => Number(/^track-(\d+)$/.exec(track.id)?.[1] ?? 0)));
  return { ...project, tracks: [...project.tracks, makeTrack(highest + 1)] };
}

/** Removes a track, only if it has no clips and is not the last one. */
export function removeTrack(project: Project, id: string): Project {
  if (project.tracks.length <= 1 || project.clips.some((clip) => clip.trackId === id)) return project;
  return { ...project, tracks: project.tracks.filter((track) => track.id !== id) };
}

/**
 * Deletes a track together with its clips. Deleting the only track leaves one empty track, so a
 * project always has somewhere to record. Sketch parts on the track are dropped too, so "Make it a
 * full song" doesn't write onto a track that is gone.
 */
export function deleteTrack(project: Project, id: string): Project {
  if (!project.tracks.some((track) => track.id === id)) return project;
  const removed = new Set(project.clips.filter((clip) => clip.trackId === id).map((clip) => clip.id));
  let tracks = project.tracks.filter((track) => track.id !== id);
  if (!tracks.length) {
    const highest = Math.max(0, ...project.tracks.map((track) => Number(/^track-(\d+)$/.exec(track.id)?.[1] ?? 0)));
    tracks = [makeTrack(highest + 1)];
  }
  let sketch = project.sketch;
  if (sketch) {
    const parts = sketch.parts.filter((part) => part.trackId !== id);
    sketch = parts.length ? { ...sketch, parts, clipIds: sketch.clipIds.filter((clipId) => !removed.has(clipId)) } : undefined;
  }
  const next: Project = { ...project, tracks, clips: project.clips.filter((clip) => !removed.has(clip.id)), sketch };
  if (!sketch) delete next.sketch;
  return next;
}

/**
 * Removes the song's written parts, keeping its produced audio: the sketch's clips go, and so do
 * their tracks once empty (a track that also holds other clips stays). The sketch itself is kept, with
 * no clips, so the song can be produced again.
 */
export function dropWrittenParts(project: Project): Project {
  const sketch = project.sketch;
  if (!sketch) return project;
  const written = new Set(sketch.clipIds);
  const songTracks = new Set([...project.clips.filter((clip) => written.has(clip.id)).map((clip) => clip.trackId), ...sketch.parts.map((part) => part.trackId)]);
  const clips = project.clips.filter((clip) => !written.has(clip.id));
  let tracks = project.tracks.filter((track) => !songTracks.has(track.id) || clips.some((clip) => clip.trackId === track.id));
  if (!tracks.length) tracks = [project.tracks[0]];
  return { ...project, clips, tracks, sketch: { ...sketch, clipIds: [] } };
}

/**
 * A song produced before the written parts were removed on producing: its latest produced clip (on
 * the "Produced (AI)" track) while the written parts are still there. Null when there is none.
 */
export function leftoverProduced(project: Project): Clip | null {
  const sketch = project.sketch;
  if (!sketch?.full || sketch.produced || !project.clips.some((clip) => sketch.clipIds.includes(clip.id))) return null;
  const producedTracks = new Set(project.tracks.filter((track) => track.name === "Produced (AI)").map((track) => track.id));
  const produced = project.clips.filter((clip) => producedTracks.has(clip.trackId) && clip.name.startsWith("Produced:"));
  return produced.length ? produced[produced.length - 1] : null;
}

/** Adds tracks until `enough` is true or the track limit is reached (check `enough` again after). */
export function withRoom(project: Project, enough: (value: Project) => boolean): Project {
  let next = project;
  while (!enough(next) && next.tracks.length < MAX_TRACKS) next = addTrack(next);
  return next;
}

/** Brings in tracks that `from` has and `project` lacks (added by withRoom on an earlier copy). */
export function includeTracks(project: Project, from: Project): Project {
  const missing = from.tracks.filter((track) => !project.tracks.some((item) => item.id === track.id));
  return missing.length ? { ...project, tracks: [...project.tracks, ...missing].slice(0, MAX_TRACKS) } : project;
}

/** Adds (or replaces) a designed instrument; a project keeps the 24 most recent. */
export function addCustomInstrument(project: Project, instrument: CustomInstrument): Project {
  const rest = (project.customInstruments ?? []).filter((item) => item.id !== instrument.id);
  return { ...project, customInstruments: [...rest, instrument].slice(-24) };
}

export const emptyTrackCount = (project: Project) => project.tracks.filter((track) => !project.clips.some((clip) => clip.trackId === track.id)).length;

export function updateTrack(project: Project, id: string, change: Partial<Track>): Project {
  return { ...project, tracks: project.tracks.map((track) => (track.id === id ? { ...track, ...change } : track)) };
}

/* Undo history: every committed edit is kept, with no limit. */
export type History = { past: Project[]; present: Project; future: Project[] };

export function historyOf(project: Project): History {
  return { past: [], present: project, future: [] };
}

/** Records an edit. `before` lets a drag record the state from before it started. */
export function commit(history: History, next: Project, before: Project = history.present): History {
  if (next === before) return { ...history, present: next };
  return { past: [...history.past, before], present: next, future: [] };
}

/** Changes the present without recording it (used while dragging). */
export function preview(history: History, next: Project): History {
  return { ...history, present: next };
}

export function undo(history: History): History {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const next = history.future[0];
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future: history.future.slice(1) };
}
