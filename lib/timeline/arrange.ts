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

/**
 * How many bars each section runs, chosen for the genre: a dance track's 16-bar intro and drops, a
 * punk song's 2-bar intro and short bridge, a hip-hop song's 16-bar verses, a pop song's double last
 * chorus. Each section is built from the 8-bar parts written for it, played again where it is longer.
 */
export type SongForm = { intro: number; verse: number; chorus: number; bridge: number; lastChorus: number; outro: number };
export const FORM_CHOICES: Record<keyof SongForm, readonly number[]> = { intro: [2, 4, 8, 16], verse: [8, 16], chorus: [8, 16], bridge: [4, 8, 16], lastChorus: [8, 16], outro: [4, 6, 8] };
export const DEFAULT_FORM: SongForm = { intro: 4, verse: 8, chorus: 8, bridge: 8, lastChorus: 8, outro: 6 };

/** A form from the AI's answer: each length kept if it is one of the choices, else the default's. */
export function cleanForm(value: unknown): SongForm {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out = { ...DEFAULT_FORM };
  for (const key of Object.keys(FORM_CHOICES) as (keyof SongForm)[]) {
    const bars = Number(raw[key]);
    if (FORM_CHOICES[key].includes(bars)) out[key] = bars;
  }
  return out;
}

/** The 8-bar parts a section is built from: verse 2 is the second verse's own version. */
type Piece = "verse" | "verse2" | "chorus" | "bridge";
const PIECE_BARS = 8;
const chordsOf = (piece: Piece) => (piece === "verse2" ? "verse" : piece);

type Section = {
  name: string;
  bars: number;
  /** The parts played, one per 8 bars in turn (a 16-bar verse plays the verse, then its development). */
  pieces: Piece[];
  roles: SongRole[];
  /**
   * The song's opening: it eases in. Chords and pad start soft and grow, the drums come in halfway
   * on cymbals only and fill into the verse, and the clip fades in over its first bar.
   */
  intro?: boolean;
  /**
   * The song's ending: the chorus hook comes back softly, then a cadence (V7 to the home chord) and a
   * final chord held to the end, so the song closes instead of stopping.
   */
  ending?: boolean;
  /** Loudness of the section's parts, 1 as written: verses sit back so the choruses lift. */
  level: number;
  /** Drums end the section with a fill into the next one. */
  fill?: boolean;
  /** Drums land with a crash on the first beat (and at the top of each 8 bars). */
  crash?: boolean;
  /** The first half is a breakdown: drums drop to cymbals and a kick on each downbeat, then build back. */
  breakdown?: boolean;
  /** The melody is doubled an octave up, for a last chorus that lifts. */
  lift?: boolean;
};

/**
 * The song's sections. With vocals, the melody instrument steps back so the vocal line is heard.
 * The string pad sets the mood in the intro, then comes in for the second verse, the choruses and
 * the bridge, so the song grows. Section lengths follow the song's form.
 */
export function songSections(vocals: boolean, form: SongForm = DEFAULT_FORM): Section[] {
  const full: Role[] = ["drums", "bass", "chords", "melody"];
  const backing: SongRole[] = ["drums", "bass", "chords", "vocal"];
  const main = vocals ? backing : full;
  return [
    { name: "Intro", bars: form.intro, pieces: ["verse"], roles: vocals ? ["chords", "melody", "pad", "drums"] : ["chords", "pad", "drums"], level: 0.8, intro: true, fill: form.intro >= 4 },
    { name: "Verse 1", bars: form.verse, pieces: ["verse", "verse2"], roles: main, level: 0.86, fill: true },
    { name: "Chorus 1", bars: form.chorus, pieces: ["chorus"], roles: [...main, "pad"], level: 1, crash: true },
    { name: "Verse 2", bars: form.verse, pieces: ["verse2", "verse"], roles: [...main, "pad"], level: 0.9, fill: true },
    { name: "Chorus 2", bars: form.chorus, pieces: ["chorus"], roles: [...main, "pad"], level: 1.02, crash: true, fill: true },
    { name: "Bridge", bars: form.bridge, pieces: ["bridge"], roles: [...main, "pad"], level: 0.88, fill: true, breakdown: true },
    { name: "Chorus 3", bars: form.lastChorus, pieces: ["chorus"], roles: vocals ? [...backing, "melody", "pad"] : [...full, "pad"], level: 1.08, crash: true, lift: true, fill: true },
    { name: "Outro", bars: form.outro, pieces: ["chorus"], roles: [...full, "pad"], ending: true, level: 0.84, crash: true },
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

export const songBars = (vocals: boolean, form?: SongForm) => songSections(vocals, form).reduce((sum, section) => sum + section.bars, 0);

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
  /** Section lengths; the default form when not given. */
  form?: SongForm;
  beatsPerBar: number;
  /** Seconds. */
  start: number;
  barSeconds: number;
};

const shifted = (notes: Note[], by: number) => notes.map((note) => ({ ...note, start: +(note.start + by).toFixed(4) }));

/** Every clip of the song, in time order. Sections with no notes for a part are left empty. */
export function buildSongClips(input: SongInput): Clip[] {
  const clips: Clip[] = [];
  const bpb = input.beatsPerBar;
  const pieceNotes = (role: SongRole, piece: Piece): Note[] => {
    if (role === "vocal") return input.vocal?.[chordsOf(piece)] ?? [];
    if (role === "pad") return [];
    if (piece === "verse2") return input.verse2?.[role]?.length ? input.verse2[role]! : (input.verse[role] ?? []);
    return input[piece][role] ?? [];
  };
  let bar = 0;
  for (const section of songSections(input.vocals, input.form)) {
    const beats = section.bars * bpb;
    for (const role of section.roles) {
      const track = input.tracks.find((item) => item.role === role);
      if (!track) continue;
      // The section's material: its 8-bar parts in turn, as many as it needs.
      let material: Note[] = [];
      if (role === "pad") material = padNotes(input.chords?.[chordsOf(section.pieces[0])] ?? [], section.bars, bpb, section.intro ? 56 : section.name === "Verse 2" ? 58 : 74);
      else {
        for (let pass = 0; pass * PIECE_BARS < section.bars; pass++) {
          let part = sliceNotes(pieceNotes(role, section.pieces[pass % section.pieces.length]), 0, PIECE_BARS * bpb);
          if (role === "drums" && section.crash && part.length) part = withCrash(part);
          material.push(...shifted(part, pass * PIECE_BARS * bpb));
        }
      }
      if (!material.length) continue;
      // The ending: the chorus hook again, then the cadence (its last two bars).
      const head = section.ending ? beats - 2 * bpb : beats;
      let notes = sliceNotes(material, 0, head);
      if (section.intro) {
        if (role === "drums") notes = notes.filter((note) => CYMBALS.has(note.pitch) && (section.bars < 4 || note.start >= beats / 2 - 1e-6));
        // A crescendo across the intro, from soft to the verse's level.
        else notes = notes.map((note) => ({ ...note, velocity: Math.max(1, Math.round(note.velocity * (0.6 + (0.4 * note.start) / beats))) }));
      }
      if (role === "drums" && section.breakdown) notes = breakdownDrums(notes, beats / 2, bpb);
      if (role === "melody" && section.lift) notes = octaveDouble(notes);
      if (role === "drums" && section.fill) notes = withFill(notes, beats, bpb);
      if (section.ending) {
        const reference = role === "drums" ? sliceNotes(pieceNotes(role, section.pieces[0]), 0, bpb) : notes.length ? notes : material;
        const cadence = cadenceNotes(role, input.key, reference, bpb);
        if (cadence) notes = [...notes, ...shifted(cadence, head)];
        else {
          // A key that can't be read: the hook runs on and its last chord is held to the end.
          notes = sliceNotes(material, 0, beats);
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
        // The song eases in rather than starting at full level.
        fadeIn: section.intro ? Math.min(input.barSeconds, duration / 4) : 0,
        // The final chord rings and dies away over its bar instead of being cut off.
        fadeOut: section.ending ? input.barSeconds * 0.7 : 0,
        midi: { instrument: track.instrument, notes },
      });
    }
    bar += section.bars;
  }
  return clips;
}

/** Lyrics as text with section headings, in the order they are sung. A last chorus twice the length of the others sings the chorus twice. */
export function lyricsText(title: string, lyrics: { verse1: string[]; verse2: string[]; chorus: string[]; bridge: string[] }, form: SongForm = DEFAULT_FORM) {
  const block = (name: string, lines: string[]) => (lines.length ? `[${name}]\n${lines.join("\n")}` : "");
  const last = form.lastChorus > form.chorus ? [...lyrics.chorus, ...lyrics.chorus] : lyrics.chorus;
  return [title, block("Verse 1", lyrics.verse1), block("Chorus", lyrics.chorus), block("Verse 2", lyrics.verse2), block("Chorus", lyrics.chorus), block("Bridge", lyrics.bridge), block("Chorus", last)]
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