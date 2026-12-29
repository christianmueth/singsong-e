/**
 * Drum hits from audio: kick, snare and hi-hat, for "Convert to notes" on a drum track or stem.
 *
 * The pitch detector used for melodies and bass lines listens for pitched notes, and drums have
 * none, so drums get their own detector. The audio is split into four bands, and a hit is a
 * sudden rise in a band's energy:
 * - sub (below 100 Hz): the kick's thump,
 * - body (160-400 Hz): the snare's shell (also in the kick, which the sub band tells apart),
 * - crack (1-4 kHz): the snare's crack (cymbals have some, a kick has almost none),
 * - air (above 8 kHz): cymbals and hi-hats (and a snare's wires).
 * Measured on recorded kits, these bands separate the three drums by 15-20 dB. Runs on the
 * computer in a moment, with no model to download. Pure functions plus one helper that filters
 * the audio with the browser's own audio engine.
 */
import type { Note } from "./model";

export const DRUM_RATE = 22050;
/** General MIDI drum notes. */
export const KICK = 36;
export const SNARE = 38;
export const HAT = 42;

export type DrumBands = { sub: Float32Array; body: Float32Array; crack: Float32Array; air: Float32Array };
export type DrumHit = { time: number; pitch: number; strength: number };

/** Whether a track or clip name sounds like drums. */
export function isDrumSource(name: string) {
  return /\b(drums?|drum kit|kit|perc(ussion)?|beat|beats|groove|snare|kick|hats?|hi-?hats?|808|909|breakbeat)\b/i.test(name);
}

const HOP = 256;
const WINDOW = 1024;

type Band = { env: Float32Array; loud: number; rate: number };

/** Energy per hop (decibels) over a short window, and the band's loud level (98th percentile). */
function prepare(samples: Float32Array, rate: number): Band {
  const frames = Math.max(0, Math.floor((samples.length - WINDOW) / HOP) + 1);
  const env = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0;
    const start = frame * HOP;
    for (let i = start; i < start + WINDOW; i++) sum += samples[i] * samples[i];
    env[frame] = 10 * Math.log10(sum / WINDOW + 1e-10);
  }
  const sorted = Array.from(env).sort((a, b) => a - b);
  return { env, loud: sorted.length ? sorted[Math.floor(sorted.length * 0.98)] : -100, rate };
}

/** A frame's time is the middle of its window. */
const timeOf = (frame: number, rate: number) => (frame * HOP + WINDOW / 2) / rate;

/** The band's level (dB) just after `time`: the loudest frame from 10 ms before to 40 ms after. */
function levelAt(band: Band, time: number) {
  const centre = (time * band.rate - WINDOW / 2) / HOP;
  const from = Math.max(0, Math.floor(centre - (0.01 * band.rate) / HOP));
  const to = Math.min(band.env.length - 1, Math.ceil(centre + (0.04 * band.rate) / HOP));
  let level = -200;
  for (let i = from; i <= to; i++) level = Math.max(level, band.env[i]);
  return level;
}

/** 0..1: 0 at 30 dB below the band's loud level, 1 at it or above. */
const strengthOf = (band: Band, level: number) => Math.max(0, Math.min(1, (level - (band.loud - 30)) / 30));

function onsets(band: Band, minGap: number): number[] {
  const { env, loud, rate } = band;
  if (env.length < 3) return [];
  // Rise over the level a few frames earlier (a hit's attack is a few milliseconds).
  const rise = new Float32Array(env.length);
  for (let i = 2; i < env.length; i++) rise[i] = Math.max(0, env[i] - Math.min(env[i - 1], env[i - 2]));
  const gapFrames = Math.max(1, Math.round((minGap * rate) / HOP));
  const found: { frame: number; peak: number }[] = [];
  for (let i = 2; i < env.length - 1; i++) {
    // A clear jump (6 dB), a local peak of the rise, and within 30 dB of the band's loud level.
    if (rise[i] < 6 || rise[i] < rise[i - 1] || rise[i] < rise[i + 1] || env[i + 1] < loud - 30) continue;
    let peak = env[i];
    for (let j = i; j < Math.min(env.length, i + 4); j++) peak = Math.max(peak, env[j]);
    const last = found[found.length - 1];
    if (last && i - last.frame < gapFrames) {
      // Two candidates too close together: keep the stronger.
      if (peak > last.peak) found[found.length - 1] = { frame: i, peak };
      continue;
    }
    found.push({ frame: i, peak });
  }
  return found.map((item) => timeOf(item.frame, rate));
}

/** Onsets in one band's audio: sudden rises in energy, at least `minGap` seconds apart. */
export function bandOnsets(samples: Float32Array, rate: number, minGap = 0.07): { time: number; strength: number }[] {
  const band = prepare(samples, rate);
  return onsets(band, minGap).map((time) => ({ time, strength: strengthOf(band, levelAt(band, time)) }));
}

/**
 * Kick, snare and hi-hat hits from the four bands.
 * - Kick: a rise in the sub band, loud for that band (a snare's or tom's sub is much quieter).
 * - Snare: a rise in the body band with a loud body and a loud crack (a kick has the body but
 *   almost no crack; a hi-hat has the crack but almost no body).
 * - Hi-hat: a rise in the air band that isn't a snare's wires. A hat played exactly with a snare
 *   can't be told apart from the snare's own wires, so it is left out; one with a kick is kept.
 */
export function detectDrumHits(bands: DrumBands, rate = DRUM_RATE): DrumHit[] {
  const sub = prepare(bands.sub, rate);
  const body = prepare(bands.body, rate);
  const crack = prepare(bands.crack, rate);
  const air = prepare(bands.air, rate);
  const hits: DrumHit[] = [];
  for (const time of onsets(sub, 0.09)) {
    const level = levelAt(sub, time);
    if (level < sub.loud - 10) continue;
    hits.push({ time, pitch: KICK, strength: strengthOf(sub, level) });
  }
  const snares: number[] = [];
  for (const time of onsets(body, 0.08)) {
    const level = levelAt(body, time);
    if (level < body.loud - 10 || levelAt(crack, time) < crack.loud - 12) continue;
    snares.push(time);
    hits.push({ time, pitch: SNARE, strength: Math.max(strengthOf(body, level), strengthOf(crack, levelAt(crack, time))) });
  }
  const kicks = hits.map((hit) => hit.time);
  for (const time of onsets(air, 0.06)) {
    const level = levelAt(air, time);
    if (level < air.loud - 18) continue;
    if (snares.some((snare) => Math.abs(snare - time) < 0.035)) continue;
    // A kick's beater reaches the air band faintly; a hat played with the kick is near full level.
    if (level < air.loud - 10 && kicks.some((kick) => Math.abs(kick - time) < 0.035)) continue;
    hits.push({ time, pitch: HAT, strength: strengthOf(air, level) });
  }
  return hits.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
}

/** Hits (seconds) → drum notes (beats), on a 1/16 grid, one of each drum per grid step. */
export function drumNotes(hits: DrumHit[], tempo: number, quantize = true): Note[] {
  const beat = 60 / tempo;
  const grid = 0.25;
  const seen = new Map<string, Note>();
  for (const hit of hits) {
    const start = quantize ? Math.round(hit.time / beat / grid) * grid : hit.time / beat;
    const velocity = Math.round(Math.min(127, Math.max(30, 50 + hit.strength * 75)));
    const key = `${hit.pitch}@${start.toFixed(4)}`;
    const existing = seen.get(key);
    if (existing && existing.velocity >= velocity) continue;
    seen.set(key, { pitch: hit.pitch, start: +Math.max(0, start).toFixed(4), length: grid, velocity });
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The filters for each band, shared by the browser helper and the tests: [type, frequency] pairs. */
export const BAND_FILTERS: Record<keyof DrumBands, [BiquadFilterType, number][]> = {
  sub: [["lowpass", 100], ["lowpass", 100]],
  body: [["highpass", 160], ["lowpass", 400]],
  crack: [["highpass", 1000], ["lowpass", 4000]],
  air: [["highpass", 8000], ["highpass", 8000]],
};

/** The clip's audio as the four mono bands at 22050 Hz, filtered by the browser's audio engine. */
export async function drumBands(buffer: AudioBuffer, offset: number, duration: number): Promise<DrumBands> {
  const length = Math.max(1, Math.ceil(duration * DRUM_RATE));
  const band = async (filters: [BiquadFilterType, number][]) => {
    const ctx = new OfflineAudioContext(1, length, DRUM_RATE);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    let node: AudioNode = source;
    for (const [type, frequency] of filters) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = 0.7;
      node.connect(filter);
      node = filter;
    }
    node.connect(ctx.destination);
    source.start(0, offset, duration);
    return (await ctx.startRendering()).getChannelData(0);
  };
  const [sub, body, crack, air] = await Promise.all([band(BAND_FILTERS.sub), band(BAND_FILTERS.body), band(BAND_FILTERS.crack), band(BAND_FILTERS.air)]);
  return { sub, body, crack, air };
}
