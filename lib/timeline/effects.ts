/**
 * Track sound presets: a little EQ, compression and reverb, picked by name rather than by knobs.
 * The same chain is built for live playback (AudioContext) and for export (OfflineAudioContext),
 * so what you hear is what you export. Each preset has an output gain so none is simply "louder"
 * (the browser's compressor adds its own make-up gain, which these values offset).
 */

export const EFFECTS = [
  { id: "dry", label: "Dry", hint: "No effects" },
  { id: "warm", label: "Warm", hint: "Fuller lows, softer highs, a small room" },
  { id: "bright", label: "Bright", hint: "Clearer and more present" },
  { id: "spacious", label: "Spacious", hint: "A large hall reverb" },
  { id: "punchy", label: "Punchy", hint: "Compressed with more attack" },
] as const;
export type EffectId = (typeof EFFECTS)[number]["id"];

export const isEffect = (value: unknown): value is EffectId => EFFECTS.some((effect) => effect.id === value);

type Eq = { type: BiquadFilterType; frequency: number; gain?: number; q?: number };
type Preset = {
  eq: Eq[];
  comp?: { threshold: number; ratio: number; attack: number; release: number; knee?: number };
  reverb?: { seconds: number; wet: number; predelay: number; tone: number };
  /** Output gain, so the preset sits at about the same loudness as Dry. */
  makeup: number;
};

const PRESETS: Record<EffectId, Preset> = {
  dry: { eq: [], makeup: 1 },
  warm: {
    eq: [
      { type: "lowshelf", frequency: 220, gain: 3 },
      { type: "highshelf", frequency: 5500, gain: -4 },
    ],
    comp: { threshold: -18, ratio: 2, attack: 0.02, release: 0.25, knee: 12 },
    reverb: { seconds: 0.9, wet: 0.14, predelay: 0.008, tone: 5000 },
    makeup: 0.56,
  },
  bright: {
    eq: [
      { type: "peaking", frequency: 300, gain: -2, q: 0.9 },
      { type: "peaking", frequency: 3200, gain: 2.5, q: 0.8 },
      { type: "highshelf", frequency: 7000, gain: 4 },
    ],
    comp: { threshold: -16, ratio: 1.8, attack: 0.015, release: 0.2, knee: 10 },
    reverb: { seconds: 0.6, wet: 0.08, predelay: 0.005, tone: 9000 },
    makeup: 0.62,
  },
  spacious: {
    eq: [
      { type: "highpass", frequency: 45, q: 0.7 },
      { type: "highshelf", frequency: 8000, gain: 1.5 },
    ],
    reverb: { seconds: 2.8, wet: 0.32, predelay: 0.03, tone: 6500 },
    makeup: 0.9,
  },
  punchy: {
    eq: [
      { type: "lowshelf", frequency: 90, gain: 2 },
      { type: "peaking", frequency: 2600, gain: 2, q: 1 },
    ],
    comp: { threshold: -22, ratio: 4, attack: 0.008, release: 0.12, knee: 4 },
    makeup: 0.36,
  },
};

/** The longest reverb tail used by a project's tracks, to extend an export so it doesn't cut off. */
export function effectTail(effects: (string | undefined)[]) {
  return Math.max(0, ...effects.map((id) => (isEffect(id) ? (PRESETS[id].reverb?.seconds ?? 0) : 0)));
}

const impulses = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/** A synthetic room: stereo noise fading exponentially, darker as it fades. Same every time. */
function impulseFor(ctx: BaseAudioContext, seconds: number, predelay: number, tone: number) {
  let cache = impulses.get(ctx);
  if (!cache) {
    cache = new Map();
    impulses.set(ctx, cache);
  }
  const key = `${seconds}|${predelay}|${tone}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const rate = ctx.sampleRate;
  const length = Math.ceil((seconds + predelay) * rate);
  const buffer = ctx.createBuffer(2, length, rate);
  const start = Math.round(predelay * rate);
  for (let c = 0; c < 2; c += 1) {
    const data = buffer.getChannelData(c);
    let seed = 1234567 + c * 7654321;
    let low = 0;
    for (let i = start; i < length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = seed / 2147483648 - 1;
      const t = (i - start) / rate;
      // The cutoff falls from `tone` as the tail decays, like a real room absorbing highs.
      const cutoff = tone * Math.exp(-t * 1.5) + 400;
      low += (white - low) * Math.min(1, (2 * Math.PI * cutoff) / rate);
      data[i] = low * Math.exp((-6.9 * t) / seconds);
    }
  }
  // Even out the overall level so a longer room isn't louder.
  let energy = 0;
  for (let c = 0; c < 2; c += 1) for (const v of buffer.getChannelData(c)) energy += v * v;
  const scale = 1 / Math.sqrt(Math.max(1e-9, energy / 2));
  for (let c = 0; c < 2; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) data[i] *= scale;
  }
  cache.set(key, buffer);
  return buffer;
}

/**
 * Connects input to output through a preset. Returns the nodes it made, so a live track can
 * disconnect them when its preset changes.
 */
export function connectEffect(ctx: BaseAudioContext, id: string | undefined, input: AudioNode, output: AudioNode): AudioNode[] {
  const preset = PRESETS[isEffect(id) ? id : "dry"];
  const made: AudioNode[] = [];
  let node: AudioNode = input;
  for (const band of preset.eq) {
    const filter = ctx.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.frequency;
    if (band.gain !== undefined) filter.gain.value = band.gain;
    if (band.q !== undefined) filter.Q.value = band.q;
    node.connect(filter);
    node = filter;
    made.push(filter);
  }
  if (preset.comp) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = preset.comp.threshold;
    comp.ratio.value = preset.comp.ratio;
    comp.attack.value = preset.comp.attack;
    comp.release.value = preset.comp.release;
    comp.knee.value = preset.comp.knee ?? 6;
    node.connect(comp);
    node = comp;
    made.push(comp);
  }
  const out = ctx.createGain();
  out.gain.value = preset.makeup;
  made.push(out);
  if (preset.reverb) {
    const { seconds, wet, predelay, tone } = preset.reverb;
    const dry = ctx.createGain();
    dry.gain.value = 1 - wet * 0.5;
    const send = ctx.createGain();
    send.gain.value = wet;
    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = impulseFor(ctx, seconds, predelay, tone);
    node.connect(dry).connect(out);
    node.connect(send).connect(convolver).connect(out);
    made.push(dry, send, convolver);
  } else {
    node.connect(out);
  }
  out.connect(output);
  return made;
}

/**
 * The master bus every mix goes through, live and in export: a rumble filter, a gentle "glue"
 * compressor that makes the parts sit together, and a limiter that catches peaks so a loud chorus
 * never clips. Returns the input node to connect tracks to.
 */
export function connectMaster(ctx: BaseAudioContext, output: AudioNode): AudioNode {
  const input = ctx.createGain();
  const rumble = ctx.createBiquadFilter();
  rumble.type = "highpass";
  rumble.frequency.value = 28;
  rumble.Q.value = 0.7;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -16;
  glue.knee.value = 10;
  glue.ratio.value = 2;
  glue.attack.value = 0.025;
  glue.release.value = 0.3;
  // The browser adds make-up gain to a compressor; this brings the level back before the limiter.
  const trim = ctx.createGain();
  trim.gain.value = 0.62;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  const ceiling = ctx.createGain();
  // Peaks land just under full scale (about -1 dB), as on a mastered record.
  ceiling.gain.value = 0.88;
  input.connect(rumble).connect(glue).connect(trim).connect(limiter).connect(ceiling).connect(output);
  return input;
}
