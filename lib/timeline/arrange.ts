/**
 * "Make it a full song": lays an 8-bar sketch, a chorus and a bridge out as intro, verse, chorus,
 * verse, chorus, bridge, chorus, outro. Each section of each part is its own clip, so any of them
 * can be edited, moved or deleted. Pure functions.
 */
import { newId, type Clip, type InstrumentId, type Note } from "./model";
import { padNotes, withCrash, withDynamics, withFill } from "./production";
import { parseKey, type Role } from "./theory";

export type PartNotes = Partial<Record<Role, Note[]>>;
export type SongRole = Role | "vocal" | "pad";
export type SongTrack = { role: SongRole; trackId: string; instrument: InstrumentId };

type Section = {
  name: string;
  bars: number;
  source: "verse" | "chorus" | "bridge";
  roles: SongRole[];
  /**
   * The song's ending: the chorus hook comes back softly, then a cadence (V7 to the home chord) and a
   * final chord held to the end, so the song closes instead of stopping.
   */
  ending?: boolean;
  /** Loudness of the section's parts, 1 as written: verses sit back so the choruses lift. */
  level: number;
  /** Drums end the section with a fill into the next one. */
  fill?: boolean;
  /** Drums land with a crash on the first beat. */
  crash?: boolean;
  /** Its own written version of the verse (verse 2 develops verse 1 instead of repeating it). */
  variant?: "verse2";
  /** The first half is a breakdown: drums drop to cymbals and a kick on each downbeat, then build back. */
  breakdown?: boolean;
  /** The melody is doubled an octave up, for a last chorus that lifts. */
  lift?: boolean;
};

/**
 * The song's sections. With vocals, the melody instrument steps back so the vocal line is heard.
 * The string pad comes in for the second verse, the choruses and the bridge, so the song grows.
 */
export function songSections(vocals: boolean): Section[] {
  const full: Role[] = ["drums", "bass", "chords", "melody"];
  const backing: SongRole[] = ["drums", "bass", "chords", "vocal"];
  const main = vocals ? backing : full;
  return [
    { name: "Intro", bars: 4, source: "verse", roles: vocals ? ["chords", "melody"] : ["chords", "drums"], level: 0.8 },
    { name: "Verse 1", bars: 8, source: "verse", roles: main, level: 0.86, fill: true },
    { name: "Chorus 1", bars: 8, source: "chorus", roles: [...main, "pad"], level: 1, crash: true },
    { name: "Verse 2", bars: 8, source: "verse", variant: "verse2", roles: [...main, "pad"], level: 0.9, fill: true },
    { name: "Chorus 2", bars: 8, source: "chorus", roles: [...main, "pad"], level: 1.02, crash: true, fill: true },
    { name: "Bridge", bars: 8, source: "bridge", roles: [...main, "pad"], level: 0.88, fill: true, breakdown: true },
    { name: "Chorus 3", bars: 8, source: "chorus", roles: vocals ? [...backing, "melody", "pad"] : [...full, "pad"], level: 1.08, crash: true, lift: true, fill: true },
    { name: "Outro", bars: 6, source: "chorus", roles: [...full, "pad"], ending: true, level: 0.84, crash: true },
  ];
}

const NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** The pitch of pitch class `pc` nearest to `near`. */
const nearest = (pc: number, near: number) => {
  const base = near - (((near - pc) % 12) + 12) % 12;
  return near - base > 6 ? base + 12 : base;
};

const middle = (notes: Note[], fallback: number) => {
  if (!notes.length) return fallback;
  const sorted = notes.map((note) => note.pitch).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * The last two bars of a song in `key`: a V7 bar resolving to the home chord, held. Each part plays
 * its own share in the register it already uses: the bass the roots, chords and pad the voicings,
 * the melody 2 then 7 resolving to 1, the drums a fill into a final crash. Null for an unreadable key
 * or a part with no part in the ending.
 */
export function cadenceNotes(role: SongRole, key: string | undefined, source: Note[], beatsPerBar: number, velocity = 84): Note[] | null {
  const home = parseKey(key);
  if (!home) return null;
  const tonic = home.tonic;
  const dominant = (tonic + 7) % 12;
  const chords = [`${NOTE_NAMES[dominant]}7`, `${NOTE_NAMES[tonic]}${home.mode === "minor" ? "m" : ""}`];
  const bar = beatsPerBar;
  const at = (pitch: number, start: number, length: number, level = velocity) => ({ pitch, start, length: +length.toFixed(4), velocity: Math.max(1, Math.min(127, Math.round(level))) });
  if (role === "chords" || role === "pad") {
    const shift = role === "chords" ? Math.round((middle(source, 65) - 65) / 12) * 12 : 0;
    return padNotes(chords, 2, bar, velocity).map((note) => ({ ...note, pitch: note.pitch + shift, length: note.start >= bar ? bar : note.length }));
  }
  if (role === "bass") {
    const low = middle(source, 40);
    return [at(nearest(dominant, low), 0, bar / 2 - 0.05), at(nearest(dominant, low), bar / 2, bar / 2 - 0.05, velocity * 0.9), at(nearest(tonic, low), bar, bar, velocity * 1.05)];
  }
  if (role === "melody") {
    const lead = source.length ? source[source.length - 1].pitch : middle(source, 72);
    const final = nearest(tonic, lead);
    // 2 then the leading tone (the V7's third), resolving up to the tonic.
    return [at(final + 2, 0, bar / 2 - 0.05, velocity * 0.9), at(final - 1, bar / 2, bar / 2 - 0.05, velocity * 0.95), at(final, bar, bar, velocity)];
  }
  if (role === "drums") {
    const groove = source.filter((note) => note.start < bar - 1e-6);
    return [...withFill(groove, bar, beatsPerBar), { pitch: 49, start: bar, length: bar, velocity: 112 }, { pitch: 36, start: bar, length: 0.5, velocity: 110 }].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  }
  return null;
}

export const songBars = (vocals: boolean) => songSections(vocals).reduce((sum, section) => sum + section.bars, 0);

/** Notes between two beats, moved so the first beat is 0. */
export function sliceNotes(notes: Note[], from: number, to: number): Note[] {
  return notes
    .filter((note) => note.start >= from - 1e-6 && note.start < to - 1e-6)
    .map((note) => ({ ...note, start: +(note.start - from).toFixed(4), length: +Math.min(note.length, to - note.start).toFixed(4) }));
}

/** In the intro the drums play only their cymbals and hats, so the song can build. */
const CYMBALS = new Set([42, 44, 46, 49, 51, 54, 70, 81]);

/** A breakdown: up to `until`, drums keep only cymbals (softer) and a kick on each downbeat. */
export function breakdownDrums(notes: Note[], until: number, beatsPerBar: number): Note[] {
  const out = notes.filter((note) => note.start >= until - 1e-6 || CYMBALS.has(note.pitch)).map((note) => (note.start < until - 1e-6 ? { ...note, velocity: Math.max(1, Math.round(note.velocity * 0.75)) } : note));
  for (let beat = 0; beat < until - 1e-6; beat += beatsPerBar) {
    if (!out.some((note) => note.pitch === 36 && Math.abs(note.start - beat) < 0.05)) out.push({ pitch: 36, start: beat, length: 0.25, velocity: 96 });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The melody doubled an octave up (softer), where the octave stays in a lead's range. */
export function octaveDouble(notes: Note[], highest = 96): Note[] {
  const doubled = notes.filter((note) => note.pitch + 12 <= highest).map((note) => ({ ...note, pitch: note.pitch + 12, velocity: Math.max(1, Math.round(note.velocity * 0.78)) }));
  return [...notes, ...doubled].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

export type SongInput = {
  tracks: SongTrack[];
  verse: PartNotes;
  /** The second verse's own parts; a part without one plays the first verse's. */
  verse2?: PartNotes;
  chorus: PartNotes;
  bridge: PartNotes;
  vocal?: { verse: Note[]; chorus: Note[]; bridge: Note[] };
  /** Chord names per bar of each section, for the string pad. */
  chords?: { verse: string[]; chorus: string[]; bridge: string[] };
  vocals: boolean;
  /** The song's key ("A minor"), for the closing cadence. */
  key?: string;
  beatsPerBar: number;
  /** Seconds. */
  start: number;
  barSeconds: number;
};

/** Every clip of the song, in time order. Sections with no notes for a part are left empty. */
export function buildSongClips(input: SongInput): Clip[] {
  const clips: Clip[] = [];
  let bar = 0;
  for (const section of songSections(input.vocals)) {
    const beats = section.bars * input.beatsPerBar;
    for (const role of section.roles) {
      const track = input.tracks.find((item) => item.role === role);
      if (!track) continue;
      const source =
        role === "vocal"
          ? input.vocal?.[section.source]
          : role === "pad"
            ? padNotes(input.chords?.[section.source] ?? [], section.bars, input.beatsPerBar, section.name === "Verse 2" ? 58 : 74)
            : (section.variant && input[section.variant]?.[role]?.length ? input[section.variant]![role] : input[section.source][role]);
      if (!source?.length) continue;
      // The ending: the chorus hook again, then the cadence (its last two bars).
      const head = section.ending ? beats - 2 * input.beatsPerBar : beats;
      let notes = sliceNotes(source, 0, head);
      if (role === "drums" && section.name === "Intro") notes = notes.filter((note) => CYMBALS.has(note.pitch));
      if (role === "drums" && section.breakdown) notes = breakdownDrums(notes, beats / 2, input.beatsPerBar);
      if (role === "melody" && section.lift) notes = octaveDouble(notes);
      if (role === "drums" && section.crash) notes = withCrash(notes);
      if (role === "drums" && section.fill) notes = withFill(notes, beats, input.beatsPerBar);
      if (section.ending) {
        const reference = role === "drums" ? sliceNotes(source, 0, input.beatsPerBar) : notes.length ? notes : source;
        const cadence = cadenceNotes(role, input.key, reference, input.beatsPerBar);
        if (cadence) notes = [...notes, ...cadence.map((note) => ({ ...note, start: +(note.start + head).toFixed(4) }))];
        else {
          // A key that can't be read: the hook runs on and its last chord is held to the end.
          notes = sliceNotes(source, 0, beats);
          const lastStart = Math.max(...notes.map((note) => note.start));
          notes = notes.map((note) => (note.start === lastStart ? { ...note, length: +(beats - note.start).toFixed(4) } : note));
        }
      }
      if (role !== "vocal") notes = withDynamics(notes, section.level);
      if (!notes.length) continue;
      const duration = section.bars * input.barSeconds;
      clips.push({
        id: newId("clip"),
        trackId: track.trackId,
        bufferId: "",
        name: section.name,
        start: input.start + bar * input.barSeconds,
        offset: 0,
        duration,
        fadeIn: 0,
        // The final chord rings and dies away over its bar instead of being cut off.
        fadeOut: section.ending ? input.barSeconds * 0.7 : 0,
        midi: { instrument: track.instrument, notes },
      });
    }
    bar += section.bars;
  }
  return clips;
}

/** Lyrics as text with section headings, in the order they are sung. */
export function lyricsText(title: string, lyrics: { verse1: string[]; verse2: string[]; chorus: string[]; bridge: string[] }) {
  const block = (name: string, lines: string[]) => (lines.length ? `[${name}]\n${lines.join("\n")}` : "");
  return [title, block("Verse 1", lyrics.verse1), block("Chorus", lyrics.chorus), block("Verse 2", lyrics.verse2), block("Chorus", lyrics.chorus), block("Bridge", lyrics.bridge), block("Chorus", lyrics.chorus)]
    .filter(Boolean)
    .join("\n\n");
}

/** A short description of a part for the AI: its range and the notes of its first two bars. */
export function describeBrief(notes: Note[] | undefined, beatsPerBar = 4): string {
  if (!notes?.length) return "nothing";
  const pitches = notes.map((note) => note.pitch);
  const firstBars = notes.filter((note) => note.start < beatsPerBar * 2).slice(0, 40);
  return `${notes.length} notes, MIDI ${Math.min(...pitches)}-${Math.max(...pitches)}; first two bars as pitch@beat: ${firstBars.map((note) => `${note.pitch}@${+note.start.toFixed(2)}`).join(" ")}`;
}