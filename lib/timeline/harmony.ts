/**
 * Estimates a song's key and chords from audio, in the browser. Simple and transparent:
 * a chromagram (how much of each of the 12 pitch classes is sounding) matched against
 * standard key profiles (Krumhansl-Kessler) and major/minor triad templates.
 * It is a starting point for the user to correct, not a definitive analysis.
 */

export const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

// Krumhansl-Kessler key profiles, starting from the tonic.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** In-place iterative radix-2 FFT; `re` and `im` must be a power of two long. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k += 1) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = start + k;
        const b = a + size / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Chroma for each segment [boundaries[i], boundaries[i+1]) in seconds, plus each segment's level.
 * Uses frequencies from 55 Hz to 2 kHz, where harmony lives.
 */
export function chromaBySegment(samples: Float32Array, rate: number, boundaries: number[]) {
  const size = 4096;
  const hop = 2048;
  const window = new Float64Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  // Pitch class for each FFT bin in range (-1 when out of range).
  const binClass = new Int8Array(size / 2).fill(-1);
  for (let bin = 1; bin < size / 2; bin += 1) {
    const f = (bin * rate) / size;
    if (f < 55 || f > 2000) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    binClass[bin] = ((Math.round(midi) % 12) + 12) % 12;
  }
  const segments = boundaries.slice(0, -1).map(() => ({ chroma: new Float64Array(12), energy: 0, frames: 0 }));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let start = 0; start + size <= samples.length; start += hop) {
    const time = (start + size / 2) / rate;
    let segment = -1;
    for (let s = 0; s < segments.length; s += 1) {
      if (time >= boundaries[s] && time < boundaries[s + 1]) {
        segment = s;
        break;
      }
    }
    if (segment < 0) continue;
    let energy = 0;
    for (let i = 0; i < size; i += 1) {
      const v = samples[start + i];
      re[i] = v * window[i];
      im[i] = 0;
      energy += v * v;
    }
    fft(re, im);
    const target = segments[segment];
    for (let bin = 1; bin < size / 2; bin += 1) {
      const pc = binClass[bin];
      if (pc < 0) continue;
      // Square root of magnitude evens out loud low notes against quieter upper ones.
      target.chroma[pc] += Math.sqrt(Math.hypot(re[bin], im[bin]));
    }
    target.energy += energy / size;
    target.frames += 1;
  }
  return segments.map((segment) => ({ chroma: normalize(segment.chroma), level: segment.frames ? Math.sqrt(segment.energy / segment.frames) : 0 }));
}

function normalize(values: Float64Array) {
  const total = values.reduce((sum, v) => sum + v, 0);
  return total > 0 ? Array.from(values, (v) => v / total) : Array.from(values, () => 0);
}

function correlation(a: number[], b: number[]) {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i += 1) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export type KeyEstimate = { tonic: number; mode: "major" | "minor"; name: string; confidence: number };

/** The best-matching key for a chroma vector, with a 0-1 confidence (how clearly it beat the runner-up). */
export function estimateKey(chroma: number[]): KeyEstimate | null {
  if (chroma.every((v) => v === 0)) return null;
  const scores: { tonic: number; mode: "major" | "minor"; score: number }[] = [];
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const rotated = chroma.map((_, i) => chroma[(i + tonic) % 12]);
    scores.push({ tonic, mode: "major", score: correlation(rotated, MAJOR_PROFILE) });
    scores.push({ tonic, mode: "minor", score: correlation(rotated, MINOR_PROFILE) });
  }
  scores.sort((a, b) => b.score - a.score);
  const [best, next] = scores;
  return { tonic: best.tonic, mode: best.mode, name: `${NOTE_NAMES[best.tonic]} ${best.mode}`, confidence: Math.max(0, Math.min(1, (best.score - next.score) * 5)) };
}

/** Chord names that belong to a key (the diatonic triads), used to break near-ties. */
function diatonic(key: KeyEstimate | null) {
  if (!key) return new Set<string>();
  const steps = key.mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  const qualities = key.mode === "major" ? ["", "m", "m", "", "", "m", "dim"] : ["m", "dim", "", "m", "m", "", ""];
  return new Set(steps.map((step, i) => `${NOTE_NAMES[(key.tonic + step) % 12]}${qualities[i]}`));
}

/** The best major or minor triad for each segment; "N" where it is too quiet to tell. */
export function estimateChords(segments: { chroma: number[]; level: number }[], key: KeyEstimate | null) {
  const inKey = diatonic(key);
  const loudest = Math.max(0, ...segments.map((segment) => segment.level));
  return segments.map((segment) => {
    if (segment.level < loudest * 0.05 || segment.chroma.every((v) => v === 0)) return "N";
    let best = "N";
    let bestScore = -Infinity;
    for (let root = 0; root < 12; root += 1) {
      for (const [quality, third] of [["", 4], ["m", 3]] as const) {
        const template = new Array(12).fill(0);
        template[root] = 1;
        template[(root + third) % 12] = 0.8;
        template[(root + 7) % 12] = 0.8;
        const name = `${NOTE_NAMES[root]}${quality}`;
        const score = correlation(segment.chroma, template) + (inKey.has(name) ? 0.06 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = name;
        }
      }
    }
    return best;
  });
}

/** Splits typed chords ("Am F C G" or "Am | F | C | G") into one entry per bar. */
export function parseChords(text: string) {
  return text
    .split(/[\s|,]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 32);
}
