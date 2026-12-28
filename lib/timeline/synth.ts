/**
 * SingSong-E's built-in instruments: a small synthesizer in plain code that turns MIDI notes into
 * audio samples. It has a few sound engines (FM, analog-style, additive, plucked string, piano,
 * sung vowels and drum kits); instruments.ts picks an engine and its settings for each instrument.
 * It is deterministic (the same notes always give the same sound) and needs no Web Audio, so it is
 * fast, testable and works offline for export. Envelopes and sweeps are updated per sample by
 * multiplication rather than recomputed, which keeps rendering quick.
 */
import { getInstrument, type Engine, type Envelope, type InstrumentDef, type Vibrato, type Wave } from "./instruments";
import type { MidiData, Note } from "./model";
import { SAMPLE_SETS } from "./sample-sets";
import { isSetLoaded, sampleData } from "./samples";

export { DRUM_NAMES } from "./instruments";
export const SYNTH_RATE = 44100;

const TAU = 2 * Math.PI;
const freq = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** A sine wave table with interpolation: much faster than Math.sin, inaudibly different. */
const TABLE_SIZE = 4096;
const SINE = new Float32Array(TABLE_SIZE + 1);
for (let i = 0; i <= TABLE_SIZE; i += 1) SINE[i] = Math.sin((TAU * i) / TABLE_SIZE);
/** sin(2π·cycles), for any number of cycles. */
function sineCycles(cycles: number) {
  const x = (cycles - Math.floor(cycles)) * TABLE_SIZE;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
}

/** Band-limited waveform correction (PolyBLEP), so high notes don't sound harsh. */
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

function oscillator(wave: Wave, phase: number, dt: number, width: number) {
  switch (wave) {
    case "saw":
      return 2 * phase - 1 - polyBlep(phase, dt);
    case "square":
    case "pulse": {
      const w = wave === "square" ? 0.5 : width;
      let other = phase + w;
      if (other >= 1) other -= 1;
      // Two saws offset by the pulse width make a band-limited pulse; recentred around zero.
      return 2 * phase - 1 - polyBlep(phase, dt) - (2 * other - 1 - polyBlep(other, dt)) + (2 * w - 1);
    }
    case "triangle":
      return 4 * Math.abs(phase - 0.5) - 1;
    default:
      return sineCycles(phase);
  }
}

/** A resonant state-variable filter (trapezoidal) with low-pass and band-pass outputs. */
class Filter {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  lp = 0;
  /** Band-pass, normalised to unity gain at the centre. */
  bp = 0;
  private readonly k: number;
  constructor(q = 0.8) {
    this.k = 1 / Math.max(0.3, q);
  }
  set(cutoff: number, rate: number) {
    const g = Math.tan((Math.PI * Math.min(Math.max(cutoff, 20), rate * 0.45)) / rate);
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
    this.lp = v2;
    this.bp = v1 * this.k;
    return v2;
  }
}

/** Seeded noise, so every render sounds the same. */
function noise(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Linear attack, exponential decay towards sustain while held, exponential release. */
function makeEnvelope(env: Envelope, rate: number, holdN: number) {
  const attackN = Math.max(1, Math.round(env.attack * rate));
  const decayMul = Math.exp(-3 / (env.decay * rate));
  const releaseMul = Math.exp(-3 / (env.release * rate));
  let decay = 1;
  let release = 1;
  let held = 0;
  return (i: number) => {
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
}

/** Pitch wobble: a multiplier on frequency, fading in after `delay` seconds. */
function vibratoAt(vibrato: Vibrato | undefined, t: number) {
  if (!vibrato) return 1;
  const fade = Math.min(1, Math.max(0, (t - (vibrato.delay ?? 0)) / 0.3));
  return 1 + vibrato.depth * fade * sineCycles(vibrato.rate * t);
}

type Voice = { out: Float32Array; at: number; total: number; f: number; velocity: number; amp: (i: number) => number; level: number; rate: number; rand: () => number };

function renderFm(e: Extract<Engine, { kind: "fm" }>, v: Voice) {
  const { out, at, total, f, velocity, amp, level, rate } = v;
  const indexMul = Math.exp(-1 / (e.indexDecay * rate));
  const tineMul = e.tine ? Math.exp(-1 / (e.tine.decay * rate)) : 0;
  const tineOn = e.tine ? f * e.tine.ratio < rate / 2 : false;
  let pc = 0;
  let pm = 0;
  let pt = 0;
  let index = e.index * (0.4 + 0.6 * velocity);
  let tine = e.tine?.level ?? 0;
  let vib = 1;
  for (let i = 0; i < total; i += 1) {
    const t = i / rate;
    if ((i & 63) === 0) vib = vibratoAt(e.vibrato, t);
    let s = sineCycles(pc + ((index + (e.indexFloor ?? 0)) * sineCycles(pm)) / TAU);
    if (tineOn && tine > 1e-4) s += tine * sineCycles(pt);
    if (e.tremolo) s *= 1 - e.tremolo.depth * (0.5 + 0.5 * sineCycles(e.tremolo.rate * t));
    out[at + i] += s * amp(i) * level;
    pc += (f * e.ratio * vib) / rate;
    pm += (f * e.modRatio * vib) / rate;
    if (e.tine) pt += (f * e.tine.ratio) / rate;
    if (pc > 1e6) pc -= Math.floor(pc);
    if (pm > 1e6) pm -= Math.floor(pm);
    index *= indexMul;
    tine *= tineMul;
  }
}

function renderSub(e: Extract<Engine, { kind: "sub" }>, v: Voice) {
  const { out, at, total, f, velocity, amp, level, rate, rand } = v;
  const count = e.detune.length;
  const phases = new Float64Array(e.detune.map((_, index) => index / count));
  const norm = 1 / Math.sqrt(count);
  const filter = new Filter(e.filter.q ?? 0.8);
  const keyScale = (f / 261.63) ** (e.filter.keyTrack ?? 0);
  const envMul = Math.exp(-(32 / rate) / (e.filter.decay ?? 1));
  const width = e.width ?? 0.5;
  const drive = e.drive ?? 0;
  const driveNorm = drive ? 1 / Math.tanh(drive) : 1;
  let sweep = 1;
  let vib = 1;
  let subPhase = 0;
  const steps = new Float64Array(count);
  for (let i = 0; i < total; i += 1) {
    if ((i & 31) === 0) {
      const t = i / rate;
      const lfo = e.filter.lfo ? 1 + e.filter.lfo.depth * sineCycles(e.filter.lfo.rate * t) : 1;
      filter.set(e.filter.cutoff * keyScale * (1 + (e.filter.env ?? 0) * velocity * sweep) * lfo, rate);
      sweep *= envMul;
      vib = vibratoAt(e.vibrato, t);
      for (let d = 0; d < count; d += 1) steps[d] = (f * (1 + e.detune[d]) * vib) / rate;
    }
    let s = 0;
    for (let d = 0; d < count; d += 1) {
      let ph = phases[d] + steps[d];
      if (ph >= 1) ph -= 1;
      phases[d] = ph;
      s += oscillator(e.wave, ph, steps[d], width);
    }
    s *= norm;
    if (e.sub) {
      subPhase += f / 2 / rate;
      if (subPhase >= 1) subPhase -= 1;
      s += e.sub * sineCycles(subPhase);
    }
    if (e.noise) s += e.noise * rand();
    filter.run(s);
    let y = e.filter.type === "bp" ? filter.bp : filter.lp;
    if (drive) y = Math.tanh(y * drive) * driveNorm;
    out[at + i] += y * amp(i) * level;
  }
}

function renderAdditive(e: Extract<Engine, { kind: "additive" }>, v: Voice) {
  const { out, at, total, f, velocity, amp, level, rate, rand } = v;
  const partials = e.partials.filter(([ratio]) => f * ratio < rate * 0.45);
  const steps = new Float64Array(partials.map(([ratio]) => (f * ratio) / rate));
  const phases = new Float64Array(partials.length);
  const levels = new Float64Array(partials.map(([, value]) => value));
  const muls = new Float64Array(partials.map(([, , decay]) => (decay ? Math.exp(-1 / (decay * rate)) : 1)));
  const breathFilter = new Filter(4);
  breathFilter.set(Math.min(f * 2, 8000), rate);
  const drive = e.drive ?? 0;
  const driveNorm = drive ? 1 / Math.tanh(drive) : 1;
  const bright = 0.6 + 0.4 * velocity;
  let vib = 1;
  let click = e.click ?? 0;
  const clickMul = Math.exp(-1 / (0.004 * rate));
  for (let i = 0; i < total; i += 1) {
    const t = i / rate;
    if ((i & 63) === 0) vib = vibratoAt(e.vibrato, t);
    let s = 0;
    for (let p = 0; p < partials.length; p += 1) {
      phases[p] += steps[p] * vib;
      if (phases[p] >= 1) phases[p] -= Math.floor(phases[p]);
      s += levels[p] * (p === 0 ? 1 : bright) * sineCycles(phases[p]);
      levels[p] *= muls[p];
    }
    if (e.tremolo) s *= 1 - e.tremolo.depth * (0.5 + 0.5 * sineCycles(e.tremolo.rate * t));
    if (e.breath) {
      breathFilter.run(rand());
      s += e.breath * 6 * breathFilter.bp;
    }
    if (click > 1e-4) {
      s += click * rand();
      click *= clickMul;
    }
    if (drive) s = Math.tanh(s * drive) * driveNorm;
    out[at + i] += s * amp(i) * level;
  }
}

/** Karplus-Strong plucked string with a fractional-delay tuning filter. */
function renderPluck(e: Extract<Engine, { kind: "pluck" }>, v: Voice) {
  const { out, at, total, f, velocity, amp, level, rate, rand } = v;
  const blend = Math.min(0.99, Math.max(0.5, e.brightness * (0.85 + 0.15 * velocity)));
  // The loop filter y = b·x[n] + (1-b)·x[n-1] adds (1-b) samples of delay; the rest is split
  // into a whole-sample delay line and a fractional all-pass for accurate tuning.
  const period = rate / f - (1 - blend);
  const length = Math.max(2, Math.floor(period - 0.1));
  const frac = period - length;
  const apC = (1 - frac) / (1 + frac);
  const loss = 10 ** (-3 / (e.decay * f));
  const line = new Float64Array(length);
  // Excitation: a noise burst, softened for darker tones, with a comb for the pick position.
  const tone = e.tone ?? 1;
  let lp = 0;
  const burst = new Float64Array(length);
  for (let i = 0; i < length; i += 1) {
    lp += (rand() - lp) * (0.2 + 0.8 * tone * (0.5 + 0.5 * velocity));
    burst[i] = lp;
  }
  const pick = Math.max(1, Math.round(length * (e.pick ?? 0.2)));
  for (let i = 0; i < length; i += 1) line[i] = burst[i] - 0.9 * burst[(i - pick + length) % length];
  let mean = 0;
  for (let i = 0; i < length; i += 1) mean += line[i] / length;
  for (let i = 0; i < length; i += 1) line[i] -= mean;
  const body = e.body ? new Filter(0.7) : null;
  body?.set(e.body ?? 20000, rate);
  const drive = e.drive ?? 0;
  const cab = drive ? new Filter(0.7) : null;
  cab?.set(3200, rate);
  let pos = 0;
  let previous = 0;
  let apX = 0;
  let apY = 0;
  for (let i = 0; i < total; i += 1) {
    const x = line[pos];
    const filtered = (blend * x + (1 - blend) * previous) * loss;
    previous = x;
    const y = apC * (filtered - apY) + apX;
    apX = filtered;
    apY = y;
    line[pos] = y;
    pos += 1;
    if (pos >= length) pos = 0;
    let s = x;
    if (body) s = body.run(s);
    if (drive && cab) s = cab.run(Math.tanh(s * drive));
    out[at + i] += s * amp(i) * level;
  }
}

function renderPiano(e: Extract<Engine, { kind: "piano" }>, v: Voice) {
  const { out, at, total, f, velocity, amp, level, rate, rand } = v;
  const count = Math.max(1, Math.min(10, Math.floor(7000 / f)));
  // Piano strings are slightly stiff, so overtones sit a little sharp of exact multiples.
  const stiffness = 0.0004 * (f / 261.63) ** 0.5;
  const baseTau = Math.min(8, Math.max(0.35, 3.2 * (261.63 / f) ** 0.7));
  const bright = e.brightness * (0.45 + 0.55 * velocity);
  const steps = new Float64Array(count);
  const phases = new Float64Array(count);
  const levels = new Float64Array(count);
  const muls = new Float64Array(count);
  for (let n = 1; n <= count; n += 1) {
    steps[n - 1] = (f * n * Math.sqrt(1 + stiffness * n * n)) / rate;
    levels[n - 1] = (1 / n ** 1.1) * (n === 1 ? 1 : bright ** ((n - 1) * 0.55));
    muls[n - 1] = Math.exp(-1 / ((baseTau / (1 + 0.35 * (n - 1))) * rate));
    phases[n - 1] = (n * 0.137) % 1;
  }
  // A second string a fraction of a cent away gives the fundamental a gentle beat.
  const detuneStep = (f * 1.0007) / rate;
  let detunePhase = 0;
  let hammer = 0.25 * velocity;
  const hammerMul = Math.exp(-1 / (0.006 * rate));
  let hammerLp = 0;
  for (let i = 0; i < total; i += 1) {
    let s = 0;
    for (let p = 0; p < count; p += 1) {
      phases[p] += steps[p];
      if (phases[p] >= 1) phases[p] -= 1;
      s += levels[p] * sineCycles(phases[p]);
      levels[p] *= muls[p];
    }
    detunePhase += detuneStep;
    if (detunePhase >= 1) detunePhase -= 1;
    s += 0.35 * levels[0] * sineCycles(detunePhase);
    if (hammer > 1e-4) {
      hammerLp += (rand() - hammerLp) * 0.3;
      s += hammer * hammerLp;
      hammer *= hammerMul;
    }
    out[at + i] += s * amp(i) * level;
  }
}

const VOWELS: Record<"a" | "o" | "u", [number, number][]> = {
  a: [[800, 1], [1150, 0.5], [2900, 0.25]],
  o: [[450, 1], [800, 0.45], [2830, 0.15]],
  u: [[325, 1], [700, 0.3], [2530, 0.1]],
};

function renderFormant(e: Extract<Engine, { kind: "formant" }>, v: Voice) {
  const { out, at, total, f, amp, level, rate, rand } = v;
  const formants = VOWELS[e.vowel].map(([centre, gain]) => {
    const filter = new Filter(8);
    filter.set(centre, rate);
    return { filter, gain };
  });
  const detunes = [-0.005, 0, 0.005];
  const phases = new Float64Array([0, 0.33, 0.66]);
  let vib = 1;
  for (let i = 0; i < total; i += 1) {
    if ((i & 63) === 0) vib = vibratoAt(e.vibrato, i / rate);
    let source = 0;
    for (let d = 0; d < 3; d += 1) {
      const dt = (f * (1 + detunes[d]) * vib) / rate;
      phases[d] += dt;
      if (phases[d] >= 1) phases[d] -= 1;
      source += oscillator("saw", phases[d], dt, 0.5);
    }
    source = source / 3 + (e.breath ?? 0) * rand();
    let s = 0;
    for (const formant of formants) {
      formant.filter.run(source);
      s += formant.filter.bp * formant.gain;
    }
    out[at + i] += s * amp(i) * level;
  }
}

/* ---------- Drum kits ---------- */

type Kit = "standard" | "808" | "dance" | "lofi";

/** The classic 808 metallic tone: six square waves at clashing pitches. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800].map((hz) => hz * 1.6);

const DRUM_ALIASES: Record<number, number> = { 35: 36, 40: 38, 44: 42, 57: 49, 59: 51, 41: 43, 45: 47, 48: 50, 63: 62, 69: 70, 82: 70 };
const DRUM_KINDS: Record<number, string> = { 36: "kick", 37: "rim", 38: "snare", 39: "clap", 42: "hat", 46: "open", 43: "tom", 47: "tom", 50: "tom", 49: "crash", 51: "ride", 54: "tambourine", 56: "cowbell", 62: "conga", 64: "conga", 70: "shaker", 75: "claves", 76: "block", 81: "triangle" };

function renderDrum(out: Float32Array, at: number, note: Note, rate: number, seed: number, kit: Kit) {
  const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
  const rand = noise(seed);
  const p = DRUM_ALIASES[note.pitch] ?? note.pitch;
  const kind = DRUM_KINDS[p];
  if (!kind) return;
  const machine = kit === "808" || kit === "dance";
  const lengths: Record<string, number> = { kick: kit === "808" ? 1.4 : 0.5, snare: 0.35, clap: 0.4, hat: 0.1, open: 0.6, crash: 2, ride: 1.2, tom: kit === "808" ? 0.8 : 0.5, rim: 0.06, tambourine: 0.35, cowbell: 0.45, conga: 0.35, shaker: 0.15, claves: 0.08, block: 0.1, triangle: 2 };
  const total = Math.min(out.length - at, Math.ceil(lengths[kind] * rate));
  if (total <= 0) return;
  const target = kit === "lofi" ? new Float32Array(total) : out;
  const offset = kit === "lofi" ? 0 : at;
  const tomPitch = p === 43 ? 95 : p === 50 ? 170 : 130;
  const congaPitch = p === 62 ? 340 : 230;
  let previous = 0;
  const metalPhase = new Float64Array(METAL.length);
  const metalFilter = new Filter(1.2);
  metalFilter.set(kind === "cowbell" ? 700 : 8000, rate);
  const toneFilter = new Filter(1.5);
  toneFilter.set(kind === "tambourine" ? 7000 : 5000, rate);
  for (let i = 0; i < total; i += 1) {
    const t = i / rate;
    const n = rand();
    // A simple high-pass on the noise for cymbals.
    const bright = n - previous;
    previous = n;
    let s = 0;
    if (kind === "kick") {
      if (kit === "808") s = Math.tanh(1.6 * Math.sin(TAU * (48 * t + (70 / 18) * (1 - Math.exp(-t * 18))))) * Math.exp(-t * 2.4) * 0.8;
      else if (kit === "dance") s = Math.sin(TAU * (50 * t + (170 / 38) * (1 - Math.exp(-t * 38)))) * Math.exp(-t * 6.5) * 0.95 + n * Math.exp(-t * 450) * 0.35;
      else s = Math.sin(TAU * (48 * t + (110 / 28) * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 7) * 0.95 + n * Math.exp(-t * 300) * 0.15;
    } else if (kind === "snare") {
      if (kit === "808") s = (Math.sin(TAU * 180 * t) * 0.5 + Math.sin(TAU * 330 * t) * 0.3) * Math.exp(-t * 22) + bright * Math.exp(-t * 13) * 0.45;
      else if (kit === "dance") s = bright * Math.exp(-t * 14) * 0.55 + Math.sin(TAU * 200 * t) * Math.exp(-t * 30) * 0.35;
      else s = n * Math.exp(-t * 16) * 0.45 + Math.sin(TAU * 185 * t) * Math.exp(-t * 28) * 0.4;
    } else if (kind === "clap") {
      const burst = t < 0.03 ? Math.exp(-((t * 1000) % 10) / 2.5) : Math.exp(-(t - 0.03) * (kit === "808" ? 9 : 14));
      s = bright * burst * 0.5;
    } else if (kind === "hat" || kind === "open" || ((kind === "crash" || kind === "ride") && machine)) {
      const decay = kind === "hat" ? 55 : kind === "open" ? 7 : kind === "crash" ? 2.2 : 4.5;
      if (machine) {
        let metal = 0;
        for (let m = 0; m < METAL.length; m += 1) {
          metalPhase[m] += METAL[m] / rate;
          if (metalPhase[m] >= 1) metalPhase[m] -= 1;
          metal += metalPhase[m] < 0.5 ? 1 : -1;
        }
        metalFilter.run(metal / 6 + bright * 0.3);
        s = metalFilter.bp * Math.exp(-t * decay) * 0.45;
      } else {
        s = bright * Math.exp(-t * (kind === "hat" ? 60 : decay)) * (kind === "hat" ? 0.3 : kind === "open" ? 0.22 : kind === "crash" ? 0.24 : 0.12);
        if (kind === "ride") s += Math.sin(TAU * 3150 * t) * Math.exp(-t * 6) * 0.05;
      }
    } else if (kind === "crash") s = bright * Math.exp(-t * 2.4) * 0.24;
    else if (kind === "ride") s = bright * Math.exp(-t * 5) * 0.12 + Math.sin(TAU * 3150 * t) * Math.exp(-t * 6) * 0.05;
    else if (kind === "tom") {
      const decay = kit === "808" ? 4 : 7;
      s = Math.sin(TAU * (tomPitch * t + ((tomPitch * 0.6) / 14) * (1 - Math.exp(-t * 14)))) * Math.exp(-t * decay) * 0.6;
    } else if (kind === "rim") s = Math.sin(TAU * 1700 * t) * Math.exp(-t * 90) * 0.4;
    else if (kind === "tambourine") {
      toneFilter.run(bright);
      s = toneFilter.bp * Math.exp(-t * 10) * (0.7 + 0.3 * Math.sin(TAU * 28 * t)) * 0.6;
    } else if (kind === "cowbell") {
      metalFilter.run((Math.sin(TAU * 540 * t) > 0 ? 0.5 : -0.5) + (Math.sin(TAU * 800 * t) > 0 ? 0.5 : -0.5));
      s = metalFilter.bp * Math.exp(-t * 9) * 0.4;
    } else if (kind === "conga") s = Math.sin(TAU * (congaPitch * t + ((congaPitch * 0.15) / 20) * (1 - Math.exp(-t * 20)))) * Math.exp(-t * 11) * 0.55 + n * Math.exp(-t * 200) * 0.08;
    else if (kind === "shaker") {
      toneFilter.run(bright);
      s = toneFilter.bp * Math.min(1, t / 0.02) * Math.exp(-t * 30) * 0.5;
    } else if (kind === "claves") s = Math.sin(TAU * 2500 * t) * Math.exp(-t * 45) * 0.45;
    else if (kind === "block") s = (Math.sin(TAU * 1050 * t) + 0.4 * Math.sin(TAU * 1680 * t)) * Math.exp(-t * 40) * 0.35;
    else if (kind === "triangle") s = (Math.sin(TAU * 4200 * t) + 0.5 * Math.sin(TAU * 6100 * t)) * Math.exp(-t * 1.6) * 0.07;
    target[offset + i] += s * (0.3 + 0.7 * velocity);
  }
  if (kit === "lofi") {
    // Dusty: darker, a lower sample rate and fewer bits.
    let lp = 0;
    let held = 0;
    for (let i = 0; i < total; i += 1) {
      lp += (target[i] - lp) * 0.35;
      if (i % 3 === 0) held = Math.round(lp * 48) / 48;
      out[at + i] += held * 0.95;
    }
  }
}

/** Reads a sample between frames, by straight-line interpolation. */
function readAt(data: Float32Array, p: number) {
  const i = Math.floor(p);
  if (i < 0 || i + 1 >= data.length) return i >= 0 && i < data.length ? data[i] : 0;
  const f = p - i;
  return data[i] + (data[i + 1] - data[i]) * f;
}

/**
 * Plays a note from a recorded instrument: the nearest recording, repitched. Sustained sets loop the
 * middle of the recording with a crossfade so long notes hold. Returns false when the set has not
 * loaded (or has no sound for a drum note), so the caller plays the synth instead.
 */
function renderSampled(out: Float32Array, at: number, note: Note, seconds: number, def: InstrumentDef, setId: string, rate: number) {
  const set = SAMPLE_SETS[setId];
  if (!set || !isSetLoaded(setId)) return false;
  let region = set.regions.find((r) => note.pitch >= r.lo && note.pitch <= r.hi);
  if (!region && set.drums) return false;
  if (!region) region = set.regions.reduce((best, r) => (Math.abs(r.center - note.pitch) < Math.abs(best.center - note.pitch) ? r : best));
  const data = sampleData(setId, region.file);
  if (!data || data.length < 64) return false;
  const ratio = set.drums ? 1 : 2 ** ((note.pitch - region.center) / 12);
  const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
  // Each recording is already evened out when loaded (samples.ts), so the sound font's own per-note
  // volume (meant for the raw recordings) is not applied again.
  const gain = def.level * (0.2 + 0.8 * velocity ** 1.3);
  const held = Math.round(seconds * rate);
  const release = Math.max(1, Math.round(set.release * rate));
  const natural = Math.floor((data.length - 1) / ratio);
  let total = set.drums ? Math.min(natural, 2 * rate) : set.sustain ? held + release : Math.min(natural, held + release);
  total = Math.min(total, out.length - at);
  if (total <= 0) return true;
  // Loop points for sustained sets, in source frames.
  const loopStart = Math.floor(data.length * 0.3);
  const loopEnd = Math.floor(data.length * 0.85);
  const fade = Math.min(4096, Math.floor((loopEnd - loopStart) / 4));
  const span = loopEnd - loopStart - fade;
  const base = loopStart + fade;
  const attack = Math.round(0.001 * rate);
  const end = Math.round(0.02 * rate);
  for (let i = 0; i < total; i += 1) {
    let p = i * ratio;
    let v: number;
    if (set.sustain && span > 0 && p >= base) {
      p = base + ((p - base) % span);
      if (p >= loopEnd - fade) {
        const t = (p - (loopEnd - fade)) / fade;
        v = readAt(data, p) * Math.cos((t * Math.PI) / 2) + readAt(data, p - span) * Math.sin((t * Math.PI) / 2);
      } else v = readAt(data, p);
    } else v = readAt(data, p);
    let env = i < attack ? i / attack : 1;
    if (!set.drums && i >= held) env *= Math.max(0, 1 - (i - held) / release) ** 2;
    if (total - i < end) env *= (total - i) / end;
    out[at + i] += v * gain * env;
  }
  return true;
}

function renderNote(out: Float32Array, at: number, note: Note, seconds: number, def: InstrumentDef, rate: number, seed: number) {
  const engine = def.engine;
  if (engine.kind === "sampled") {
    if (rate === SYNTH_RATE && renderSampled(out, at, note, seconds, def, engine.set, rate)) return;
    renderNote(out, at, note, seconds, getInstrument(engine.fallback), rate, seed);
    return;
  }
  if (engine.kind === "drums") {
    renderDrum(out, at, note, rate, seed, engine.kit);
    return;
  }
  const f = freq(note.pitch);
  const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
  // Sound continues for the release after the note ends.
  const tail = Math.min(2.5, def.env.release * 1.6);
  const total = Math.min(out.length - at, Math.ceil((seconds + tail) * rate));
  if (total <= 0) return;
  const voice: Voice = {
    out,
    at,
    total,
    f,
    velocity,
    amp: makeEnvelope(def.env, rate, Math.round(seconds * rate)),
    level: def.level * (0.35 + 0.65 * velocity),
    rate,
    rand: noise(seed),
  };
  if (engine.kind === "fm") renderFm(engine, voice);
  else if (engine.kind === "sub") renderSub(engine, voice);
  else if (engine.kind === "additive") renderAdditive(engine, voice);
  else if (engine.kind === "pluck") renderPluck(engine, voice);
  else if (engine.kind === "piano") renderPiano(engine, voice);
  else renderFormant(engine, voice);
}

/**
 * Renders a MIDI clip's notes to mono samples, `seconds` long, at the given tempo.
 * Notes are in beats from the start of the clip's content.
 */
export function renderMidi(midi: MidiData, tempo: number, seconds: number, rate = SYNTH_RATE) {
  const out = new Float32Array(Math.max(1, Math.ceil(seconds * rate)));
  const beat = 60 / tempo;
  const def = getInstrument(midi.instrument);
  midi.notes.forEach((note, index) => {
    const at = Math.round(note.start * beat * rate);
    if (at < 0 || at >= out.length) return;
    renderNote(out, at, note, Math.max(0.02, note.length * beat), def, rate, index + 1 + note.pitch * 131);
  });
  // Gentle soft clip so dense chords never distort harshly.
  for (let i = 0; i < out.length; i += 1) {
    const x = out[i];
    if (x > 0.8 || x < -0.8) out[i] = Math.tanh(x);
  }
  return out;
}
