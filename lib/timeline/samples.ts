/**
 * Loads the recorded instruments' samples (public/samples/<set>/) once per page, decoded to mono at
 * the synth's sample rate. Until a set has loaded, its instruments play their synth fallback.
 */
import { SAMPLE_SETS } from "./sample-sets";

/** Same as synth.ts's SYNTH_RATE (not imported, since synth.ts imports this file). */
const SYNTH_RATE = 44100;

const decoded = new Map<string, Map<string, Float32Array>>();
const loading = new Map<string, Promise<boolean>>();

/** The decoded sample for one file of a set, or undefined if the set has not loaded. */
export function sampleData(set: string, file: string) {
  return decoded.get(set)?.get(file);
}

export const isSetLoaded = (set: string) => decoded.has(set);

async function decodeFile(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  const bytes = await response.arrayBuffer();
  // decodeAudioData converts to the context's rate, so every sample ends up at SYNTH_RATE.
  const ctx = new OfflineAudioContext(1, 1, SYNTH_RATE);
  const audio = await ctx.decodeAudioData(bytes);
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c += 1) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i += 1) mono[i] += channel[i] / audio.numberOfChannels;
  }
  return normalize(mono);
}

/**
 * Scales a recording so its loudest moment (50 ms window) is at a fixed level. Sources record at
 * different volumes; this keeps every note of every recorded instrument even, and the instrument
 * levels in instruments.ts then balance them against the synth sounds.
 */
export function normalize(data: Float32Array, target = 0.2) {
  const size = Math.round(0.05 * SYNTH_RATE);
  let sum = 0;
  let loudest = 0;
  for (let i = 0; i < data.length; i += 1) {
    sum += data[i] * data[i];
    if (i >= size) sum -= data[i - size] * data[i - size];
    if (i >= size - 1 || i === data.length - 1) loudest = Math.max(loudest, sum / Math.min(size, i + 1));
  }
  const rms = Math.sqrt(Math.max(0, loudest));
  if (rms < 1e-5) return data;
  const scale = Math.min(40, target / rms);
  for (let i = 0; i < data.length; i += 1) data[i] *= scale;
  return data;
}

/** Loads a set's files. Resolves true when ready, false if it failed (the synth fallback keeps playing). */
export function loadSampleSet(set: string): Promise<boolean> {
  if (decoded.has(set)) return Promise.resolve(true);
  const existing = loading.get(set);
  if (existing) return existing;
  const info = SAMPLE_SETS[set];
  if (!info || typeof window === "undefined") return Promise.resolve(false);
  const files = [...new Set(info.regions.map((region) => region.file))];
  const promise = Promise.all(files.map(async (file) => [file, await decodeFile(`/samples/${set}/${encodeURIComponent(file)}`)] as const))
    .then((entries) => {
      decoded.set(set, new Map(entries));
      return true;
    })
    .catch((error) => {
      console.warn("Could not load recorded instrument", set, error);
      loading.delete(set);
      return false;
    });
  loading.set(set, promise);
  return promise;
}
