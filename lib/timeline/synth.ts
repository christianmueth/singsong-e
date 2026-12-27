/**
 * SingSong-E's built-in instruments: a small synthesizer in plain code that turns MIDI notes into
 * audio samples. It is deterministic (the same notes always give the same sound) and needs no
 * Web Audio, so it is fast, testable and works offline for export.
 */
import type { InstrumentId, MidiData, Note } from "./model";

export const SYNTH_RATE = 44100;

const freq = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** A sine wave table with interpolation: much faster than Math.sin, inaudibly different. */
const TABLE_SIZE = 4096;
const SINE = new Float32Array(TABLE_SIZE + 1);
for (let i = 0; i <= TABLE_SIZE; i += 1) SINE[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
/** sin(2π·cycles), for any number of cycles. */
function sineCycles(cycles: number) {
  const x = (cycles - Math.floor(cycles)) * TABLE_SIZE;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
}

/** Band-limited sawtooth correction (PolyBLEP), so high notes don't sound harsh. */
function polyBlep(t: number, dt: number) {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** A resonant low-pass filter (state-variable, trapezoidal). */
class LowPass {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  constructor(private readonly k = 1.2) {}
  set(cutoff: number, rate: number) {
    const g = Math.tan((Math.PI * Math.min(cutoff, rate * 0.45)) / rate);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x: number) {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    return v2;
  }
}

/** Seeded noise, so drums sound the same on every render. */
function noise(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 4294967296) * 2 - 1;
  };
}

type Envelope = { attack: number; decay: number; sustain: number; release: number };

const ENVELOPES: Record<Exclude<InstrumentId, "drums">, Envelope> = {
  keys: { attack: 0.003, decay: 1.6, sustain: 0, release: 0.25 },
  bass: { attack: 0.004, decay: 0.4, sustain: 0.75, release: 0.06 },
  lead: { attack: 0.01, decay: 0.5, sustain: 0.75, release: 0.15 },
  pad: { attack: 0.35, decay: 1.5, sustain: 0.8, release: 0.8 },
};

const LEVELS: Record<Exclude<InstrumentId, "drums">, number> = { keys: 0.3, bass: 0.42, lead: 0.2, pad: 0.13 };

/**
 * Renders one melodic note into `out`, starting at sample `at`. Envelopes and filter sweeps are
 * updated by multiplying each sample rather than recomputed, which keeps rendering fast.
 */
function renderTone(out: Float32Array, at: number, note: Note, seconds: number, instrument: Exclude<InstrumentId, "drums">, rate: number) {
  const env = ENVELOPES[instrument];
  const f = freq(note.pitch);
  const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
  const tail = instrument === "keys" ? Math.min(env.release, 0.25) : env.release;
  const total = Math.min(out.length - at, Math.ceil((seconds + tail) * rate));
  const level = LEVELS[instrument] * (0.35 + 0.65 * velocity);
  // Envelope: linear attack, exponential decay towards sustain while held, exponential release.
  const attackN = Math.max(1, Math.round(env.attack * rate));
  const holdN = Math.round(seconds * rate);
  const decayMul = Math.exp(-3 / (env.decay * rate));
  const releaseMul = Math.exp(-3 / (env.release * rate));
  let decay = 1;
  let release = 1;
  let held = 0;
  const amplitude = (i: number) => {
    if (i < holdN) {
      if (i < attackN) held = i / attackN;
      else {
        held = env.sustain + (1 - env.sustain) * decay;
        decay *= decayMul;
      }
      return held;
    }
    release *= releaseMul;
    return held * release;
  };

  if (instrument === "keys") {
    // Electric piano: a sine whose brightness (FM depth) fades as the note rings, plus a short tine.
    const step = f / rate;
    const fmMul = Math.exp(-5 / rate);
    const tineMul = Math.exp(-20 / rate);
    const tineOn = f * 14 < rate / 2;
    let phase = 0;
    let fm = 1.8 * velocity;
    let tine = 0.12;
    for (let i = 0; i < total; i += 1) {
      let sample = sineCycles(phase + ((0.25 + fm) * sineCycles(phase)) / (2 * Math.PI));
      if (tineOn && tine > 1e-4) sample += tine * sineCycles(phase * 14);
      out[at + i] += sample * amplitude(i) * level;
      phase += step;
      if (phase >= 1) phase -= 1;
      fm *= fmMul;
      tine *= tineMul;
    }
    return;
  }

  const filter = new LowPass(instrument === "bass" ? 1.0 : 1.3);
  const detunes = instrument === "pad" ? [-0.007, 0, 0.007] : instrument === "lead" ? [-0.004, 0.004] : [0];
  const count = detunes.length;
  const steps = new Float64Array(detunes.map((d) => (f * (1 + d)) / rate));
  const phases = new Float64Array(detunes.map((_, index) => index / count));
  const norm = 1 / Math.sqrt(count);
  const sweepMul = Math.exp(-(instrument === "bass" ? 9 : 3) * (32 / rate));
  let sweep = 1;
  const subStep = f / 2 / rate;
  let subPhase = 0;
  for (let i = 0; i < total; i += 1) {
    if ((i & 31) === 0) {
      const cutoff = instrument === "bass" ? 160 + 2200 * velocity * sweep : instrument === "lead" ? 900 + 3400 * sweep : 1300 + 400 * Math.sin((i / rate) * 1.3);
      filter.set(cutoff, rate);
      sweep *= sweepMul;
    }
    let sample = 0;
    for (let d = 0; d < count; d += 1) {
      let ph = phases[d] + steps[d];
      if (ph >= 1) ph -= 1;
      phases[d] = ph;
      sample += 2 * ph - 1 - polyBlep(ph, steps[d]);
    }
    sample *= norm;
    if (instrument === "bass") {
      // A sine one octave down keeps the low end solid.
      subPhase += subStep;
      if (subPhase >= 1) subPhase -= 1;
      sample = sample * 0.6 + sineCycles(subPhase) * 0.7;
    }
    out[at + i] += filter.run(sample) * amplitude(i) * level;
  }
}
/** General MIDI drum sounds that the drum kit plays. Other pitches are silent on the drum kit. */
export const DRUM_NAMES: Record<number, string> = {
  49: "Crash",
  51: "Ride",
  46: "Open hat",
  42: "Closed hat",
  50: "High tom",
  47: "Mid tom",
  43: "Low tom",
  39: "Clap",
  38: "Snare",
  37: "Rim",
  36: "Kick",
};

function renderDrum(out: Float32Array, at: number, note: Note, rate: number, seed: number) {
  const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
  const rand = noise(seed);
  const p = note.pitch;
  const kind =
    p === 35 || p === 36 ? "kick" : p === 38 || p === 40 ? "snare" : p === 39 ? "clap" : p === 42 || p === 44 ? "hat" : p === 46 ? "open" : p === 49 || p === 57 ? "crash" : p === 51 || p === 59 ? "ride" : [41, 43, 45, 47, 48, 50].includes(p) ? "tom" : p === 37 ? "rim" : null;
  if (!kind) return;
  const seconds = { kick: 0.45, snare: 0.3, clap: 0.35, hat: 0.08, open: 0.5, crash: 1.8, ride: 1.0, tom: 0.45, rim: 0.05 }[kind];
  const total = Math.min(out.length - at, Math.ceil(seconds * rate));
  const tomPitch = 80 + (p - 41) * 14;
  let previous = 0;
  for (let i = 0; i < total; i += 1) {
    const t = i / rate;
    const n = rand();
    // A simple high-pass on the noise for cymbals.
    const bright = n - previous;
    previous = n;
    let sample = 0;
    if (kind === "kick") sample = Math.sin(2 * Math.PI * (48 * t + (110 / 28) * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 7) * 0.95 + n * Math.exp(-t * 300) * 0.15;
    else if (kind === "snare") sample = n * Math.exp(-t * 16) * 0.45 + Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 28) * 0.4;
    else if (kind === "clap") {
      const burst = t < 0.03 ? Math.exp(-((t * 1000) % 10) / 2.5) : Math.exp(-(t - 0.03) * 14);
      sample = bright * burst * 0.5;
    } else if (kind === "hat") sample = bright * Math.exp(-t * 60) * 0.3;
    else if (kind === "open") sample = bright * Math.exp(-t * 7) * 0.22;
    else if (kind === "crash") sample = bright * Math.exp(-t * 2.4) * 0.24;
    else if (kind === "ride") sample = bright * Math.exp(-t * 5) * 0.12 + Math.sin(2 * Math.PI * 3150 * t) * Math.exp(-t * 6) * 0.05;
    else if (kind === "tom") sample = Math.sin(2 * Math.PI * (tomPitch * t + ((tomPitch * 0.6) / 14) * (1 - Math.exp(-t * 14)))) * Math.exp(-t * 7) * 0.6;
    else sample = Math.sin(2 * Math.PI * 1700 * t) * Math.exp(-t * 90) * 0.4;
    out[at + i] += sample * (0.3 + 0.7 * velocity);
  }
}

/**
 * Renders a MIDI clip's notes to mono samples, `seconds` long, at the given tempo.
 * Notes are in beats from the start of the clip's content.
 */
export function renderMidi(midi: MidiData, tempo: number, seconds: number, rate = SYNTH_RATE) {
  const out = new Float32Array(Math.max(1, Math.ceil(seconds * rate)));
  const beat = 60 / tempo;
  midi.notes.forEach((note, index) => {
    const at = Math.round(note.start * beat * rate);
    if (at < 0 || at >= out.length) return;
    if (midi.instrument === "drums") renderDrum(out, at, note, rate, index + 1 + note.pitch * 131);
    else renderTone(out, at, note, Math.max(0.02, note.length * beat), midi.instrument, rate);
  });
  // Gentle soft clip so dense chords never distort harshly.
  for (let i = 0; i < out.length; i += 1) {
    const x = out[i];
    if (x > 0.8 || x < -0.8) out[i] = Math.tanh(x);
  }
  return out;
}
