/**
 * SingSong-E's instrument list. Each instrument picks one of the synth's sound engines and sets
 * its parameters; the menus, the piano roll and the AI's playing ranges all read from here.
 * The ids "keys", "bass", "lead", "pad" and "drums" are kept from the first version so saved
 * projects keep their sounds.
 */
import { SAMPLE_SETS } from "./sample-sets";

export type Envelope = { attack: number; decay: number; sustain: number; release: number };
export type Vibrato = { rate: number; depth: number; delay?: number };
export type Wave = "saw" | "square" | "pulse" | "triangle" | "sine";

export type Engine =
  /** Frequency modulation: electric pianos, bells, mallets. */
  | { kind: "fm"; ratio: number; modRatio: number; index: number; indexDecay: number; indexFloor?: number; tine?: { ratio: number; level: number; decay: number }; tremolo?: { rate: number; depth: number }; vibrato?: Vibrato }
  /** Analog-style: oscillators into a filter with its own envelope. */
  | {
      kind: "sub";
      wave: Wave;
      width?: number;
      detune: number[];
      sub?: number;
      noise?: number;
      filter: { type?: "lp" | "bp"; cutoff: number; env?: number; decay?: number; q?: number; keyTrack?: number; lfo?: { rate: number; depth: number } };
      drive?: number;
      vibrato?: Vibrato;
    }
  /** Sums of sine partials [ratio, level, decay seconds (optional)]: organs, flutes, bells. */
  | { kind: "additive"; partials: [number, number, number?][]; tremolo?: { rate: number; depth: number }; vibrato?: Vibrato; breath?: number; click?: number; drive?: number }
  /** Plucked string (Karplus-Strong): guitars, harp, bass guitar, harpsichord. */
  | { kind: "pluck"; brightness: number; decay: number; body?: number; drive?: number; pick?: number; tone?: number }
  /** Modelled piano: slightly stretched overtones that fade at different speeds, plus hammer noise. */
  | { kind: "piano"; brightness: number }
  /** Sung vowels: a buzzy source through vocal formant filters. */
  | { kind: "formant"; vowel: "a" | "o" | "u"; vibrato?: Vibrato; breath?: number }
  | { kind: "drums"; kit: "standard" | "808" | "dance" | "lofi" }
  /** Recorded samples (public/samples/<set>), with a synth instrument that plays until they have loaded. */
  | { kind: "sampled"; set: string; fallback: string };

export type InstrumentDef = {
  id: string;
  label: string;
  category: Category;
  /** How the AI is told about the instrument. */
  words: string;
  /** Comfortable MIDI range for writing parts. */
  range: [number, number];
  env: Envelope;
  /** Output level, balanced by ear and by measurement so instruments sit at similar loudness. */
  level: number;
  engine: Engine;
};

export const CATEGORIES = ["Keys", "Bass", "Guitar & plucked", "Orchestral", "Synths", "Drums"] as const;
export type Category = (typeof CATEGORIES)[number];

const HOLD: Envelope = { attack: 0.002, decay: 1, sustain: 1, release: 0.12 };
const PERC = (release = 0.2): Envelope => ({ attack: 0.002, decay: 1, sustain: 1, release });

export const INSTRUMENT_DEFS: InstrumentDef[] = [
  // Keys
  { id: "piano", label: "Grand piano", category: "Keys", words: "acoustic grand piano", range: [28, 100], env: PERC(0.35), level: 0.18, engine: { kind: "piano", brightness: 0.6 } },
  { id: "keys", label: "Electric piano", category: "Keys", words: "electric piano (Rhodes-style)", range: [36, 96], env: { attack: 0.003, decay: 1.6, sustain: 0, release: 0.25 }, level: 0.3, engine: { kind: "fm", ratio: 1, modRatio: 1, index: 1.8, indexDecay: 0.2, indexFloor: 0.25, tine: { ratio: 14, level: 0.12, decay: 0.05 } } },
  { id: "wurli", label: "Wurly piano", category: "Keys", words: "Wurlitzer-style electric piano", range: [40, 92], env: { attack: 0.003, decay: 1.2, sustain: 0.1, release: 0.2 }, level: 0.26, engine: { kind: "fm", ratio: 1, modRatio: 2, index: 1.4, indexDecay: 0.15, indexFloor: 0.35, tremolo: { rate: 5.5, depth: 0.25 } } },
  { id: "organ", label: "Jazz organ", category: "Keys", words: "drawbar jazz organ", range: [36, 96], env: { attack: 0.005, decay: 1, sustain: 1, release: 0.05 }, level: 0.14, engine: { kind: "additive", partials: [[0.5, 0.8], [1, 1], [1.5, 0.8], [2, 0.25], [3, 0.5, 0.25]], tremolo: { rate: 6.5, depth: 0.12 }, click: 0.12 } },
  { id: "rockorgan", label: "Rock organ", category: "Keys", words: "overdriven rock organ", range: [36, 96], env: { attack: 0.005, decay: 1, sustain: 1, release: 0.06 }, level: 0.13, engine: { kind: "additive", partials: [[0.5, 1], [1, 1], [1.5, 0.9], [2, 0.8], [3, 0.6], [4, 0.5], [6, 0.3], [8, 0.25]], tremolo: { rate: 6.8, depth: 0.15 }, click: 0.15, drive: 2.2 } },
  { id: "churchorgan", label: "Church organ", category: "Keys", words: "pipe organ", range: [36, 96], env: { attack: 0.08, decay: 1, sustain: 1, release: 0.5 }, level: 0.12, engine: { kind: "additive", partials: [[0.5, 0.9], [1, 1], [2, 0.7], [3, 0.35], [4, 0.45], [6, 0.2], [8, 0.25]], breath: 0.02 } },
  { id: "harpsichord", label: "Harpsichord", category: "Keys", words: "harpsichord", range: [41, 89], env: PERC(0.12), level: 0.42, engine: { kind: "pluck", brightness: 0.97, decay: 1.6, pick: 0.12, body: 6000 } },
  { id: "clavinet", label: "Clavinet", category: "Keys", words: "funky clavinet", range: [41, 84], env: { attack: 0.002, decay: 0.5, sustain: 0.2, release: 0.05 }, level: 0.504, engine: { kind: "sub", wave: "pulse", width: 0.2, detune: [0], filter: { type: "bp", cutoff: 900, env: 3, decay: 0.15, q: 1.4, keyTrack: 0.6 } } },
  { id: "vibraphone", label: "Vibraphone", category: "Keys", words: "vibraphone", range: [53, 89], env: { attack: 0.002, decay: 3.5, sustain: 0, release: 0.4 }, level: 0.3, engine: { kind: "fm", ratio: 1, modRatio: 4, index: 0.9, indexDecay: 0.08, indexFloor: 0.05, tremolo: { rate: 5.5, depth: 0.35 } } },
  { id: "marimba", label: "Marimba", category: "Keys", words: "marimba", range: [45, 96], env: PERC(0.1), level: 0.4, engine: { kind: "additive", partials: [[1, 1, 0.5], [3.93, 0.35, 0.08], [9.2, 0.08, 0.03]], click: 0.08 } },
  { id: "glockenspiel", label: "Glockenspiel", category: "Keys", words: "glockenspiel", range: [72, 108], env: PERC(0.3), level: 0.28, engine: { kind: "additive", partials: [[1, 1, 1.8], [2.76, 0.45, 0.6], [5.4, 0.2, 0.25], [8.93, 0.08, 0.12]] } },
  { id: "musicbox", label: "Music box", category: "Keys", words: "music box", range: [60, 103], env: PERC(0.25), level: 0.183, engine: { kind: "fm", ratio: 1, modRatio: 5.04, index: 1.6, indexDecay: 0.12, indexFloor: 0.05 } },
  { id: "kalimba", label: "Kalimba", category: "Keys", words: "kalimba (thumb piano)", range: [55, 91], env: PERC(0.2), level: 0.36, engine: { kind: "additive", partials: [[1, 1, 1.1], [5.92, 0.3, 0.07], [2.01, 0.12, 0.3]], click: 0.04 } },
  { id: "steeldrum", label: "Steel drum", category: "Keys", words: "Caribbean steel pan", range: [55, 91], env: PERC(0.2), level: 0.3, engine: { kind: "additive", partials: [[1, 1, 0.9], [2.0, 0.55, 0.5], [3.02, 0.25, 0.3], [4.1, 0.08, 0.15]] } },

  // Bass
  { id: "bass", label: "Synth bass", category: "Bass", words: "analog synth bass", range: [28, 60], env: { attack: 0.004, decay: 0.4, sustain: 0.75, release: 0.06 }, level: 0.163, engine: { kind: "sub", wave: "saw", detune: [0], sub: 0.7 / 0.6, filter: { cutoff: 160, env: 13.75, decay: 0.11, q: 1 } } },
  { id: "fingerbass", label: "Electric bass", category: "Bass", words: "fingered electric bass guitar", range: [28, 60], env: PERC(0.08), level: 0.62, engine: { kind: "pluck", brightness: 0.6, decay: 2.6, body: 1600, tone: 0.5 } },
  { id: "upright", label: "Upright bass", category: "Bass", words: "acoustic upright (double) bass", range: [28, 55], env: PERC(0.1), level: 1.13, engine: { kind: "pluck", brightness: 0.52, decay: 1.4, body: 800, tone: 0.35 } },
  { id: "subbass", label: "Sub bass", category: "Bass", words: "deep sine sub bass", range: [24, 52], env: { attack: 0.006, decay: 1, sustain: 1, release: 0.08 }, level: 0.246, engine: { kind: "additive", partials: [[1, 1], [2, 0.06]] } },
  { id: "acidbass", label: "Acid bass", category: "Bass", words: "squelchy acid (303-style) bass", range: [28, 60], env: { attack: 0.003, decay: 0.3, sustain: 0.8, release: 0.05 }, level: 0.2, engine: { kind: "sub", wave: "saw", detune: [0], filter: { cutoff: 220, env: 10, decay: 0.18, q: 5, keyTrack: 0.4 }, drive: 2.5 } },
  { id: "reese", label: "Reese bass", category: "Bass", words: "wide detuned Reese bass", range: [26, 55], env: { attack: 0.01, decay: 1, sustain: 1, release: 0.1 }, level: 0.196, engine: { kind: "sub", wave: "saw", detune: [-0.012, 0.012], sub: 0.5, filter: { cutoff: 600, env: 0.8, decay: 0.6, q: 1.1, lfo: { rate: 0.4, depth: 0.25 } } } },
  { id: "fmbass", label: "FM bass", category: "Bass", words: "punchy FM synth bass", range: [28, 60], env: { attack: 0.002, decay: 0.5, sustain: 0.6, release: 0.06 }, level: 0.36, engine: { kind: "fm", ratio: 1, modRatio: 1, index: 3, indexDecay: 0.12, indexFloor: 0.4 } },

  // Guitar & plucked
  { id: "nylon", label: "Nylon guitar", category: "Guitar & plucked", words: "nylon-string classical guitar", range: [40, 84], env: PERC(0.15), level: 0.5, engine: { kind: "pluck", brightness: 0.62, decay: 2.4, body: 2600, pick: 0.2, tone: 0.6 } },
  { id: "steelguitar", label: "Acoustic guitar", category: "Guitar & plucked", words: "steel-string acoustic guitar", range: [40, 84], env: PERC(0.15), level: 0.45, engine: { kind: "pluck", brightness: 0.82, decay: 3.2, body: 5000, pick: 0.15 } },
  { id: "cleanguitar", label: "Clean electric guitar", category: "Guitar & plucked", words: "clean electric guitar", range: [40, 88], env: PERC(0.12), level: 0.45, engine: { kind: "pluck", brightness: 0.72, decay: 3.6, body: 3800, pick: 0.25 } },
  { id: "overdrive", label: "Overdrive guitar", category: "Guitar & plucked", words: "overdriven rock electric guitar", range: [40, 88], env: PERC(0.1), level: 0.2, engine: { kind: "pluck", brightness: 0.78, decay: 4, body: 3200, pick: 0.2, drive: 7 } },
  { id: "harp", label: "Harp", category: "Guitar & plucked", words: "concert harp", range: [36, 96], env: PERC(0.3), level: 0.69, engine: { kind: "pluck", brightness: 0.62, decay: 4.5, body: 4200, pick: 0.5, tone: 0.7 } },
  { id: "banjo", label: "Banjo", category: "Guitar & plucked", words: "bluegrass banjo", range: [48, 84], env: PERC(0.1), level: 0.717, engine: { kind: "pluck", brightness: 0.92, decay: 1.1, body: 6500, pick: 0.1 } },
  { id: "koto", label: "Koto", category: "Guitar & plucked", words: "Japanese koto", range: [48, 88], env: PERC(0.15), level: 0.739, engine: { kind: "pluck", brightness: 0.88, decay: 2, body: 5500, pick: 0.08 } },
  { id: "pizzicato", label: "Pizzicato strings", category: "Guitar & plucked", words: "pizzicato string section", range: [36, 91], env: PERC(0.1), level: 0.926, engine: { kind: "pluck", brightness: 0.55, decay: 0.6, body: 3000, pick: 0.3 } },

  // Orchestral
  { id: "strings", label: "String ensemble", category: "Orchestral", words: "lush string section", range: [36, 96], env: { attack: 0.25, decay: 1, sustain: 1, release: 0.5 }, level: 0.12, engine: { kind: "sub", wave: "saw", detune: [-0.006, 0, 0.006], filter: { cutoff: 2000, keyTrack: 0.3, q: 0.8 }, vibrato: { rate: 5, depth: 0.004, delay: 0.3 } } },
  { id: "violin", label: "Solo violin", category: "Orchestral", words: "expressive solo violin", range: [55, 100], env: { attack: 0.08, decay: 1, sustain: 1, release: 0.2 }, level: 0.14, engine: { kind: "sub", wave: "saw", detune: [0], filter: { cutoff: 2800, keyTrack: 0.3, q: 1.3 }, vibrato: { rate: 5.6, depth: 0.006, delay: 0.18 } } },
  { id: "cello", label: "Cello", category: "Orchestral", words: "warm solo cello", range: [36, 76], env: { attack: 0.1, decay: 1, sustain: 1, release: 0.25 }, level: 0.16, engine: { kind: "sub", wave: "saw", detune: [0], filter: { cutoff: 1300, keyTrack: 0.3, q: 1.2 }, vibrato: { rate: 5, depth: 0.005, delay: 0.2 } } },
  { id: "brass", label: "Brass section", category: "Orchestral", words: "punchy brass section", range: [41, 84], env: { attack: 0.04, decay: 0.4, sustain: 0.85, release: 0.15 }, level: 0.13, engine: { kind: "sub", wave: "saw", detune: [-0.004, 0.004], filter: { cutoff: 500, env: 4, decay: 0.25, keyTrack: 0.5, q: 0.9 }, vibrato: { rate: 5, depth: 0.003, delay: 0.4 } } },
  { id: "trumpet", label: "Trumpet", category: "Orchestral", words: "solo trumpet", range: [54, 86], env: { attack: 0.03, decay: 0.3, sustain: 0.85, release: 0.1 }, level: 0.14, engine: { kind: "sub", wave: "saw", detune: [0], filter: { cutoff: 800, env: 3.5, decay: 0.15, keyTrack: 0.6, q: 1 }, vibrato: { rate: 5.5, depth: 0.005, delay: 0.3 } } },
  { id: "horn", label: "French horn", category: "Orchestral", words: "mellow French horn", range: [41, 77], env: { attack: 0.08, decay: 0.5, sustain: 0.9, release: 0.25 }, level: 0.2, engine: { kind: "sub", wave: "saw", detune: [0], filter: { cutoff: 450, env: 1, decay: 0.4, keyTrack: 0.5, q: 0.8 } } },
  { id: "flute", label: "Flute", category: "Orchestral", words: "flute", range: [60, 96], env: { attack: 0.06, decay: 1, sustain: 1, release: 0.12 }, level: 0.26, engine: { kind: "additive", partials: [[1, 1], [2, 0.2], [3, 0.07]], breath: 0.06, vibrato: { rate: 5, depth: 0.004, delay: 0.25 } } },
  { id: "clarinet", label: "Clarinet", category: "Orchestral", words: "clarinet", range: [50, 91], env: { attack: 0.04, decay: 1, sustain: 1, release: 0.1 }, level: 0.16, engine: { kind: "sub", wave: "square", detune: [0], filter: { cutoff: 1500, keyTrack: 0.5, q: 0.8 }, vibrato: { rate: 5, depth: 0.002, delay: 0.4 } } },
  { id: "oboe", label: "Oboe", category: "Orchestral", words: "oboe", range: [58, 91], env: { attack: 0.04, decay: 1, sustain: 1, release: 0.1 }, level: 0.14, engine: { kind: "sub", wave: "pulse", width: 0.15, detune: [0], filter: { type: "bp", cutoff: 1400, keyTrack: 0.4, q: 1.1 }, vibrato: { rate: 5.5, depth: 0.004, delay: 0.25 } } },
  { id: "sax", label: "Saxophone", category: "Orchestral", words: "breathy tenor saxophone", range: [44, 80], env: { attack: 0.03, decay: 0.4, sustain: 0.85, release: 0.1 }, level: 0.13, engine: { kind: "sub", wave: "pulse", width: 0.35, detune: [0], noise: 0.05, filter: { cutoff: 900, env: 1.5, decay: 0.3, keyTrack: 0.5, q: 1.2 }, drive: 1.6, vibrato: { rate: 5, depth: 0.005, delay: 0.3 } } },
  { id: "choir", label: "Choir (aah)", category: "Orchestral", words: "choir singing aah", range: [48, 84], env: { attack: 0.25, decay: 1, sustain: 1, release: 0.5 }, level: 0.491, engine: { kind: "formant", vowel: "a", vibrato: { rate: 5, depth: 0.004, delay: 0.2 }, breath: 0.02 } },
  { id: "choirooh", label: "Choir (ooh)", category: "Orchestral", words: "choir singing ooh", range: [48, 84], env: { attack: 0.3, decay: 1, sustain: 1, release: 0.6 }, level: 1.7, engine: { kind: "formant", vowel: "u", vibrato: { rate: 5, depth: 0.004, delay: 0.2 }, breath: 0.02 } },
  { id: "timpani", label: "Timpani", category: "Orchestral", words: "orchestral timpani", range: [38, 57], env: PERC(0.4), level: 0.258, engine: { kind: "additive", partials: [[1, 1, 1.6], [1.5, 0.5, 1.0], [1.99, 0.3, 0.7], [2.44, 0.15, 0.4]], click: 0.2 } },

  // Synths
  { id: "lead", label: "Synth lead", category: "Synths", words: "bright saw synth lead", range: [55, 96], env: { attack: 0.01, decay: 0.5, sustain: 0.75, release: 0.15 }, level: 0.2, engine: { kind: "sub", wave: "saw", detune: [-0.004, 0.004], filter: { cutoff: 900, env: 3.8, decay: 0.33, q: 1.3 } } },
  { id: "squarelead", label: "Square lead", category: "Synths", words: "hollow square-wave synth lead", range: [55, 96], env: { attack: 0.005, decay: 0.4, sustain: 0.8, release: 0.1 }, level: 0.15, engine: { kind: "sub", wave: "square", detune: [0], filter: { cutoff: 1800, env: 1.5, decay: 0.2, q: 1 }, vibrato: { rate: 5.5, depth: 0.003, delay: 0.3 } } },
  { id: "sinelead", label: "Sine lead", category: "Synths", words: "smooth whistling sine lead", range: [60, 100], env: { attack: 0.02, decay: 1, sustain: 1, release: 0.12 }, level: 0.201, engine: { kind: "additive", partials: [[1, 1], [2, 0.08], [3, 0.03]], vibrato: { rate: 5.5, depth: 0.005, delay: 0.25 } } },
  { id: "supersaw", label: "Supersaw", category: "Synths", words: "huge trance supersaw", range: [48, 96], env: { attack: 0.01, decay: 1, sustain: 1, release: 0.3 }, level: 0.1, engine: { kind: "sub", wave: "saw", detune: [-0.018, -0.009, 0, 0.009, 0.018], filter: { cutoff: 5000, q: 0.8 } } },
  { id: "pluck", label: "Synth pluck", category: "Synths", words: "short bright synth pluck", range: [48, 96], env: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.15 }, level: 0.398, engine: { kind: "sub", wave: "saw", detune: [-0.005, 0.005], filter: { cutoff: 350, env: 12, decay: 0.12, q: 1.2, keyTrack: 0.4 } } },
  { id: "chip", label: "Chiptune", category: "Synths", words: "8-bit chiptune square wave", range: [48, 96], env: { attack: 0.001, decay: 0.2, sustain: 0.7, release: 0.03 }, level: 0.12, engine: { kind: "sub", wave: "pulse", width: 0.25, detune: [0], filter: { cutoff: 9000, q: 0.7 } } },
  { id: "bellsynth", label: "Bell synth", category: "Synths", words: "glassy FM bell synth", range: [55, 100], env: PERC(0.4), level: 0.24, engine: { kind: "fm", ratio: 1, modRatio: 3.5, index: 2.5, indexDecay: 0.5, indexFloor: 0.1 } },
  { id: "synthbrass", label: "Synth brass", category: "Synths", words: "80s synth brass", range: [41, 84], env: { attack: 0.03, decay: 0.4, sustain: 0.8, release: 0.2 }, level: 0.12, engine: { kind: "sub", wave: "saw", detune: [-0.006, 0.006], filter: { cutoff: 450, env: 5, decay: 0.3, q: 1 } } },
  { id: "pad", label: "Pad", category: "Synths", words: "soft synth pad", range: [40, 84], env: { attack: 0.35, decay: 1.5, sustain: 0.8, release: 0.8 }, level: 0.13, engine: { kind: "sub", wave: "saw", detune: [-0.007, 0, 0.007], filter: { cutoff: 1300, q: 0.77, lfo: { rate: 0.21, depth: 0.3 } } } },
  { id: "warmpad", label: "Warm pad", category: "Synths", words: "warm analog pad", range: [40, 84], env: { attack: 0.6, decay: 1, sustain: 1, release: 1 }, level: 0.16, engine: { kind: "sub", wave: "saw", detune: [-0.008, 0, 0.008], filter: { cutoff: 700, q: 0.8 }, vibrato: { rate: 4, depth: 0.002 } } },
  { id: "glasspad", label: "Glass pad", category: "Synths", words: "shimmering glassy pad", range: [48, 91], env: { attack: 0.4, decay: 1, sustain: 1, release: 1 }, level: 0.22, engine: { kind: "fm", ratio: 1, modRatio: 3, index: 0.6, indexDecay: 2, indexFloor: 0.4, tremolo: { rate: 3, depth: 0.15 } } },
  { id: "sweeppad", label: "Sweep pad", category: "Synths", words: "slowly sweeping filter pad", range: [40, 84], env: { attack: 0.5, decay: 1, sustain: 1, release: 1 }, level: 0.14, engine: { kind: "sub", wave: "saw", detune: [-0.007, 0, 0.007], filter: { cutoff: 600, q: 2, lfo: { rate: 0.15, depth: 0.85 } } } },

  // Drums
  { id: "drums", label: "Standard kit", category: "Drums", words: "acoustic-style drum kit", range: [35, 81], env: HOLD, level: 1, engine: { kind: "drums", kit: "standard" } },
  { id: "drums808", label: "808 kit", category: "Drums", words: "Roland TR-808 style drum machine (boomy kick, snappy clap)", range: [35, 81], env: HOLD, level: 1, engine: { kind: "drums", kit: "808" } },
  { id: "drumsdance", label: "Dance kit", category: "Drums", words: "punchy 909-style dance drum machine", range: [35, 81], env: HOLD, level: 1, engine: { kind: "drums", kit: "dance" } },
  { id: "drumslofi", label: "Lo-fi kit", category: "Drums", words: "dusty, crunchy lo-fi hip-hop drum kit", range: [35, 81], env: HOLD, level: 1, engine: { kind: "drums", kit: "lofi" } },
];

/** Recorded instruments: real samples, listed after the synth ones in each group. */
const RECORDED: { id: string; label: string; category: Category; words: string; set: string; fallback: string; level: number }[] = [
  { id: "rpiano", label: "Grand piano (recorded)", category: "Keys", words: "recorded acoustic grand piano (Steinway)", set: "rpiano", fallback: "piano", level: 1.3 },
  { id: "rorgan", label: "Pipe organ (recorded)", category: "Keys", words: "recorded pipe organ", set: "rorgan", fallback: "churchorgan", level: 0.9 },
  { id: "rharpsichord", label: "Harpsichord (recorded)", category: "Keys", words: "recorded Flemish harpsichord", set: "rharpsichord", fallback: "harpsichord", level: 0.55 },
  { id: "rvibes", label: "Vibraphone (recorded)", category: "Keys", words: "recorded vibraphone, soft mallets", set: "rvibes", fallback: "vibraphone", level: 1.6 },
  { id: "rmarimba", label: "Marimba (recorded)", category: "Keys", words: "recorded marimba", set: "rmarimba", fallback: "marimba", level: 1.35 },
  { id: "rxylo", label: "Xylophone (recorded)", category: "Keys", words: "recorded xylophone", set: "rxylo", fallback: "marimba", level: 2 },
  { id: "rupright", label: "Upright bass (recorded)", category: "Bass", words: "recorded plucked upright (double) bass", set: "rupright", fallback: "upright", level: 1.05 },
  { id: "rebass", label: "Electric bass (recorded)", category: "Bass", words: "recorded electric bass guitar", set: "rebass", fallback: "fingerbass", level: 0.8 },
  { id: "rharp", label: "Harp (recorded)", category: "Guitar & plucked", words: "recorded concert harp", set: "rharp", fallback: "harp", level: 1.05 },
  { id: "rstrings", label: "String section (recorded)", category: "Orchestral", words: "recorded string section (cellos and violins), lush and sustained", set: "rstrings", fallback: "strings", level: 0.8 },
  { id: "rcello", label: "Cello (recorded)", category: "Orchestral", words: "recorded solo cello", set: "rcello", fallback: "cello", level: 0.95 },
  { id: "rsax", label: "Tenor sax (recorded)", category: "Orchestral", words: "recorded tenor saxophone", set: "rsax", fallback: "sax", level: 0.7 },
  { id: "rdrums", label: "Acoustic kit (recorded)", category: "Drums", words: "recorded acoustic drum kit and percussion", set: "rdrums", fallback: "drums", level: 1.5 },
];
for (const item of RECORDED) {
  const set = SAMPLE_SETS[item.set];
  const fallback = INSTRUMENT_DEFS.find((def) => def.id === item.fallback);
  if (!set || !fallback) continue;
  // The writing range: the fallback's comfortable range, within the notes the samples cover.
  const lo = Math.max(fallback.range[0], set.regions[0].lo);
  const hi = Math.min(fallback.range[1], set.regions[set.regions.length - 1].hi);
  INSTRUMENT_DEFS.push({
    id: item.id,
    label: item.label,
    category: item.category,
    words: item.words,
    range: set.drums ? fallback.range : [lo, Math.max(lo + 12, hi)],
    env: { attack: 0.002, decay: 1, sustain: 1, release: set.release },
    level: item.level,
    engine: { kind: "sampled", set: item.set, fallback: item.fallback },
  });
}
// Keep each group together in menus: synth instruments first, then recorded ones.
INSTRUMENT_DEFS.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));

const BY_ID = new Map(INSTRUMENT_DEFS.map((def) => [def.id, def]));

/** The instrument for an id; unknown ids (for example from a newer version) fall back to the electric piano. */
export function getInstrument(id: string): InstrumentDef {
  return BY_ID.get(id) ?? (BY_ID.get("keys") as InstrumentDef);
}

export const isInstrument = (id: unknown): id is string => typeof id === "string" && BY_ID.has(id);

/**
 * Instruments people designed (custom-instruments.ts), added while the page or server runs. Only
 * "custom-" ids, so a built-in can't be replaced; the oldest are dropped past a limit.
 */
const MAX_CUSTOM = 300;
const customIds: string[] = [];
export function registerInstrument(def: InstrumentDef) {
  if (!def.id.startsWith("custom-")) return;
  if (!BY_ID.has(def.id)) {
    customIds.push(def.id);
    if (customIds.length > MAX_CUSTOM) BY_ID.delete(customIds.shift() as string);
  }
  BY_ID.set(def.id, def);
}
export const isDrumKit = (id: string) => {
  const engine = getInstrument(id).engine;
  return engine.kind === "drums" || (engine.kind === "sampled" && Boolean(SAMPLE_SETS[engine.set]?.drums));
};
/** The sample set a recorded instrument needs, if any. */
export const sampleSetOf = (id: string) => {
  const engine = getInstrument(id).engine;
  return engine.kind === "sampled" ? engine.set : null;
};

/** General MIDI drum and percussion sounds every kit plays, with their names. */
export const DRUM_NAMES: Record<number, string> = {
  36: "Kick",
  37: "Rim",
  38: "Snare",
  39: "Clap",
  42: "Closed hat",
  43: "Low tom",
  46: "Open hat",
  47: "Mid tom",
  49: "Crash",
  50: "High tom",
  51: "Ride",
  54: "Tambourine",
  56: "Cowbell",
  62: "High conga",
  64: "Low conga",
  70: "Shaker",
  75: "Claves",
  76: "Wood block",
  81: "Triangle",
};

/** Piano-roll rows for drums, top to bottom: cymbals, percussion, toms, then snare and kick. */
export const DRUM_ROWS = [49, 51, 46, 42, 54, 70, 81, 56, 76, 75, 62, 64, 50, 47, 43, 39, 38, 37, 36];
