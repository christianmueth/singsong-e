/**
 * Drum hits from audio: kick, snare, hi-hat and toms, for "Convert to notes" on a drum track or stem.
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
export const LOW_TOM = 43;
export const MID_TOM = 47;
export const HIGH_TOM = 50;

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
 * The exact moment a hit starts, to within a couple of milliseconds. The coarse detector finds a
 * hit to within a window (and a kick's thump builds up more slowly than its beater's click, so it
 * reads late); this looks from 50 ms before to 30 ms after for the steepest jump in fine energy
 * (3 ms windows) of the sum of the bands that drum sounds in.
 */
function refine(signals: Float32Array[], time: number, rate: number) {
  const SIZE = 64;
  const STEP = 32;
  const length = signals[0].length;
  const from = Math.max(0, Math.round((time - 0.05) * rate));
  const to = Math.min(length - SIZE, Math.round((time + 0.03) * rate));
  if (to <= from) return time;
  const energy: number[] = [];
  const starts: number[] = [];
  // Four windows of context before the search range, so a jump right at its start still counts.
  for (let start = Math.max(0, from - 4 * STEP); start <= to; start += STEP) {
    let sum = 0;
    for (let i = start; i < start + SIZE; i++) {
      let value = 0;
      for (const signal of signals) value += signal[i];
      sum += value * value;
    }
    energy.push(10 * Math.log10(sum / SIZE + 1e-10));
    starts.push(start);
  }
  let best = -1;
  let bestRise = 0;
  for (let k = 1; k < energy.length; k++) {
    if (starts[k] < from) continue;
    let floor = energy[k - 1];
    for (let j = Math.max(0, k - 4); j < k; j++) floor = Math.min(floor, energy[j]);
    const rise = energy[k] - floor;
    if (rise > bestRise) {
      bestRise = rise;
      best = k;
    }
  }
  // No clear jump: keep the coarse time. The attack entered the window near its end.
  return best < 0 || bestRise < 6 ? time : (starts[best] + SIZE - STEP / 2) / rate;
}

/** Whether a band stays within `db` of its level for the next `seconds` (a held note, not a hit). */
function sustains(band: Band, time: number, db: number, seconds: number) {
  const level = levelAt(band, time);
  const from = Math.ceil((time * band.rate - WINDOW / 2) / HOP + (0.06 * band.rate) / HOP);
  const to = Math.min(band.env.length - 1, Math.floor((time * band.rate - WINDOW / 2) / HOP + (seconds * band.rate) / HOP));
  if (to <= from) return false;
  for (let i = from; i <= to; i++) if (band.env[i] < level - db) return false;
  return true;
}

/** A tom's pitch (Hz): zero crossings of the body band from 5 to 45 ms after the hit. */
function pitchOf(signal: Float32Array, time: number, rate: number) {
  const from = Math.max(1, Math.round((time + 0.005) * rate));
  const to = Math.min(signal.length, Math.round((time + 0.045) * rate));
  let crossings = 0;
  for (let i = from; i < to; i++) if (signal[i - 1] < 0 !== signal[i] < 0) crossings++;
  return to > from ? crossings / 2 / ((to - from) / rate) : 0;
}

/** Whether a band jumps by 6 dB at `time` over its level 30-60 ms before (silence before the start counts). */
function jumps(band: Band, time: number) {
  const level = levelAt(band, time);
  if (level < band.loud - 24) return false;
  const centre = (time * band.rate - WINDOW / 2) / HOP;
  const from = Math.floor(centre - (0.06 * band.rate) / HOP);
  const to = Math.ceil(centre - (0.03 * band.rate) / HOP);
  // Within the first window there is no "before" to compare with.
  if (to < 1) return true;
  let before = -200;
  for (let i = Math.max(0, from); i <= to; i++) before = Math.max(before, band.env[i]);
  return level - before >= 6;
}

/**
 * Kick, snare and hi-hat hits from the four bands.
 * - Kick: a rise in the sub band, loud for that band (a snare's or tom's sub is much quieter),
 *   that dies away like a drum or comes with a click. A low rise that holds with no click is a
 *   bass note that leaked into the drum stem.
 * - Snare: a rise in the body band with a loud body and a crack nearly as loud (a kick has the
 *   body but almost no crack; a hi-hat has the crack but almost no body).
 * - Tom: a rise in the body band with little crack that dies away: low, mid or high by its pitch.
 * - Hi-hat: a rise in the air band that isn't a snare's wires. A hat played exactly with a snare
 *   can't be told apart from the snare's own wires, so it is left out; one with a kick is kept.
 * Each hit's time is then sharpened to the moment its attack starts.
 */
export function detectDrumHits(bands: DrumBands, rate = DRUM_RATE): DrumHit[] {
  const sub = prepare(bands.sub, rate);
  const body = prepare(bands.body, rate);
  const crack = prepare(bands.crack, rate);
  const air = prepare(bands.air, rate);
  const hits: DrumHit[] = [];
  // A beater's click is high: a bass note's start reaches the body band but hardly the crack or air.
  const clickNear = (time: number) => [crack, air].some((band) => jumps(band, time));
  for (const time of onsets(sub, 0.09)) {
    const level = levelAt(sub, time);
    if (level < sub.loud - 10) continue;
    if (sustains(sub, time, 3, 0.25) && !clickNear(time)) continue;
    hits.push({ time, pitch: KICK, strength: strengthOf(sub, level) });
  }
  const kicks = hits.map((hit) => hit.time);
  const snares: number[] = [];
  for (const time of onsets(body, 0.08)) {
    const level = levelAt(body, time);
    if (level < body.loud - 10) continue;
    // With a kick, the body band carries the kick's own boom: something else is there only when
    // the body is about as loud as the kick's thump.
    if (kicks.some((kick) => Math.abs(kick - time) < 0.035) && level < levelAt(sub, time) - 2) continue;
    // A snare cracks nearly as loud as its shell; a tom is a tuned thump with little crack. (The
    // air band can't tell them apart: a hi-hat often rings with a tom.)
    const crackLevel = levelAt(crack, time);
    if (crackLevel >= level - 15) {
      if (crackLevel < crack.loud - 12) continue;
      snares.push(time);
      hits.push({ time, pitch: SNARE, strength: Math.max(strengthOf(body, level), strengthOf(crack, crackLevel)) });
      continue;
    }
    // A tom, unless it is a held note (leaked bass or chords).
    if (sustains(body, time, 3, 0.25)) continue;
    const frequency = pitchOf(bands.body, time, rate);
    hits.push({ time, pitch: frequency < 150 ? LOW_TOM : frequency < 200 ? MID_TOM : HIGH_TOM, strength: strengthOf(body, level) });
    // A low tom reaches the sub band too: a "kick" at the same moment that is quieter there than
    // the tom is above it was the tom.
    if (level > levelAt(sub, time) + 3) {
      const kick = hits.findIndex((hit) => hit.pitch === KICK && Math.abs(hit.time - time) < 0.035);
      if (kick >= 0) hits.splice(kick, 1);
    }
  }
  for (const time of onsets(air, 0.06)) {
    const level = levelAt(air, time);
    if (level < air.loud - 18) continue;
    if (snares.some((snare) => Math.abs(snare - time) < 0.035)) continue;
    // A kick's beater reaches the air band faintly; a hat played with the kick is near full level.
    if (level < air.loud - 10 && kicks.some((kick) => Math.abs(kick - time) < 0.035)) continue;
    hits.push({ time, pitch: HAT, strength: strengthOf(air, level) });
  }
  const tom = [bands.sub, bands.body, bands.crack];
  const sounds: Record<number, Float32Array[]> = {
    [KICK]: [bands.sub, bands.body, bands.crack],
    [SNARE]: [bands.body, bands.crack, bands.air],
    [HAT]: [bands.crack, bands.air],
    [LOW_TOM]: tom,
    [MID_TOM]: tom,
    [HIGH_TOM]: tom,
  };
  for (const hit of hits) hit.time = +refine(sounds[hit.pitch], hit.time, rate).toFixed(4);
  return hits.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
}

const GRID = 0.25;

/**
 * Where the song's own 1/16 grid sits near each hit, as a fraction of a step (-0.5..0.5), or null
 * where the hits nearby don't follow a steady 1/16 grid at this tempo (a different tempo, swing,
 * a fill). Found from the hits within 3 seconds, so a song that drifts a little still lines up.
 */
function localGrid(hits: DrumHit[], beat: number): (number | null)[] {
  const step = GRID * beat;
  const angle = hits.map((hit) => (2 * Math.PI * hit.time) / step);
  return hits.map((hit) => {
    let x = 0;
    let y = 0;
    let weight = 0;
    let count = 0;
    for (let j = 0; j < hits.length; j++) {
      if (Math.abs(hits[j].time - hit.time) > 3) continue;
      const w = 0.3 + hits[j].strength;
      x += w * Math.cos(angle[j]);
      y += w * Math.sin(angle[j]);
      weight += w;
      count++;
    }
    // At least 6 hits that agree closely (resultant length 0.8 ≈ within ±1/12 of a step).
    if (count < 6 || Math.hypot(x, y) / weight < 0.8) return null;
    return Math.atan2(y, x) / (2 * Math.PI);
  });
}

/**
 * Hits (seconds) → drum notes (beats). With `quantize`, each hit snaps to the 1/16 grid of the
 * song's own beat where the hits around it follow one, so the notes tidy up but still line up
 * with the audio, whether or not the song starts on the project's grid. Where the song's beat
 * matches the project's grid to within 12 ms, notes land exactly on the project's grid. Hits
 * that don't follow a grid keep their real time. One of each drum per moment.
 */
export function drumNotes(hits: DrumHit[], tempo: number, quantize = true): Note[] {
  const beat = 60 / tempo;
  const sorted = [...hits].sort((a, b) => a.time - b.time);
  const phases = quantize ? localGrid(sorted, beat) : sorted.map(() => null);
  const notes: Note[] = [];
  const last = new Map<number, Note>();
  sorted.forEach((hit, index) => {
    const exact = hit.time / beat;
    let phase = phases[index];
    if (phase !== null && Math.abs(phase) * GRID * beat < 0.012) phase = 0;
    let start = exact;
    if (phase !== null) {
      const snapped = (Math.round(exact / GRID - phase) + phase) * GRID;
      // Snap only hits that sit close to a grid line (within a fifth of a step).
      if (Math.abs(snapped - exact) <= GRID * 0.2) start = snapped;
    }
    start = +Math.max(0, start).toFixed(4);
    const velocity = Math.round(Math.min(127, Math.max(30, 50 + hit.strength * 75)));
    const previous = last.get(hit.pitch);
    // Two hits of one drum closer than a 1/32 note (or on the same grid step) are one hit.
    if (previous && start - previous.start < GRID / 2 - 1e-6) {
      if (velocity > previous.velocity) previous.velocity = velocity;
      return;
    }
    const note: Note = { pitch: hit.pitch, start, length: GRID, velocity };
    notes.push(note);
    last.set(hit.pitch, note);
  });
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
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
