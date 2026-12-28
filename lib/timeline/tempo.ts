/**
 * Tempo detection for imported audio: finds where notes start (onsets), the beat spacing that
 * repeats most, and where the beats and bar lines fall, so the grid can be lined up with the song.
 * Pure functions on mono samples; the browser resamples to about 11 kHz first.
 */

const HOP = 128;
const SIZE = 1024;

/** In-place radix-2 FFT (re/im arrays of a power-of-two length). */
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
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** Onset strength per frame (spectral flux, all bands and low band), with the local average removed. */
export function onsetEnvelope(samples: Float32Array, rate: number) {
  const frames = Math.max(0, Math.floor((samples.length - SIZE) / HOP));
  const all = new Float64Array(frames);
  const low = new Float64Array(frames);
  const window = new Float64Array(SIZE).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const lowBin = Math.max(2, Math.round((150 * SIZE) / rate));
  const maxBin = Math.min(SIZE / 2, Math.round((5000 * SIZE) / rate));
  /** Pitch-class energy (chroma, 12 per frame) from 80 Hz to 2 kHz, for spotting chord changes. */
  const BANDS = 12;
  const pitchClass = new Int8Array(maxBin).fill(-1);
  for (let k = 1; k < maxBin; k += 1) {
    const hz = (k * rate) / SIZE;
    if (hz >= 80 && hz <= 2000) pitchClass[k] = (((Math.round(12 * Math.log2(hz / 440)) + 9) % 12) + 12) % 12;
  }
  const bands = new Float32Array(frames * BANDS);
  let previous = new Float64Array(maxBin);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let f = 0; f < frames; f += 1) {
    const offset = f * HOP;
    for (let i = 0; i < SIZE; i += 1) {
      re[i] = samples[offset + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const current = new Float64Array(maxBin);
    let flux = 0;
    let lowFlux = 0;
    for (let k = 1; k < maxBin; k += 1) {
      current[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const rise = current[k] - previous[k];
      if (rise > 0) {
        flux += rise;
        if (k <= lowBin) lowFlux += rise;
      }
    }
    for (let k = 1; k < maxBin; k += 1) if (pitchClass[k] >= 0) bands[f * BANDS + pitchClass[k]] += Math.hypot(re[k], im[k]);
    all[f] = flux;
    low[f] = lowFlux;
    previous = current;
  }
  // Remove the slowly changing level so only the jumps count.
  const detrend = (env: Float64Array) => {
    const out = new Float64Array(env.length);
    const half = Math.round((0.25 * rate) / HOP);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < Math.min(half, env.length); i += 1) {
      sum += env[i];
      count += 1;
    }
    for (let i = 0; i < env.length; i += 1) {
      if (i + half < env.length) {
        sum += env[i + half];
        count += 1;
      }
      if (i - half - 1 >= 0) {
        sum -= env[i - half - 1];
        count -= 1;
      }
      out[i] = Math.max(0, env[i] - sum / count);
    }
    return out;
  };
  return { all: detrend(all), low: detrend(low), bands, bandCount: BANDS, peak: all.reduce((max, value) => Math.max(max, value), 0), fps: rate / HOP };
}

export type TempoResult = {
  bpm: number;
  /** 0-1: how clearly one tempo stood out. */
  confidence: number;
  /** Seconds into the audio of the first downbeat (beat 1 of a bar). */
  firstDownbeat: number;
};

/** Value of an envelope at a fractional frame. */
const at = (env: Float64Array, position: number) => {
  const i = Math.floor(position);
  if (i < 0 || i + 1 >= env.length) return 0;
  const t = position - i;
  return env[i] * (1 - t) + env[i + 1] * t;
};

/** The song's tempo between 70 and 180 BPM, and where its first downbeat is; null if no beat is found. */
export function detectTempo(samples: Float32Array, rate: number, beatsPerBar = 4): TempoResult | null {
  const { all, low, bands, bandCount, peak, fps } = onsetEnvelope(samples, rate);
  // Too short, or no clear note starts at all (silence, a steady tone).
  if (all.length < fps * 4 || peak < 2) return null;
  const p95 = [...all].sort((a, b) => a - b)[Math.floor(all.length * 0.95)];
  if (p95 < 5) return null;
  const minLag = Math.floor((fps * 60) / 200);
  const ac = new Float64Array(Math.ceil((fps * 60) / 50) * 2 + 2);
  for (let lag = minLag; lag < ac.length; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < all.length; i += 1) sum += all[i] * all[i + lag];
    ac[lag] = sum / (all.length - lag);
  }
  const acAt = (lag: number) => at(ac, lag);
  // Coarse: score each tempo by its beat and its multiples, with a gentle preference for 90-140 BPM.
  let coarse = 120;
  let coarseScore = -Infinity;
  for (let bpm = 70; bpm <= 180; bpm += 0.25) {
    const lag = (fps * 60) / bpm;
    const score = (acAt(lag) + 0.5 * acAt(lag * 2) + 0.25 * acAt(lag * 4) + 0.25 * acAt(lag / 2)) * Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.8) ** 2);
    if (score > coarseScore) {
      coarseScore = score;
      coarse = bpm;
    }
  }
  // Fine: the tempo and phase whose beats land on the most onsets across the whole song.
  const comb = (period: number) => {
    let bestSum = -Infinity;
    let bestPhase = 0;
    for (let p = 0; p < period; p += 0.5) {
      let sum = 0;
      for (let x = p; x < all.length; x += period) sum += at(all, x);
      if (sum > bestSum) {
        bestSum = sum;
        bestPhase = p;
      }
    }
    return { sum: bestSum, phase: bestPhase };
  };
  let bpm = coarse;
  let fit = comb((fps * 60) / coarse);
  for (let candidate = coarse - 1.5; candidate <= coarse + 1.5; candidate += 0.05) {
    const result = comb((fps * 60) / candidate);
    if (result.sum > fit.sum) {
      fit = result;
      bpm = candidate;
    }
  }
  // Most music sits on a whole-number tempo: prefer it when it fits almost as well.
  const whole = Math.round(bpm);
  const wholeFit = comb((fps * 60) / whole);
  if (wholeFit.sum >= fit.sum * 0.97) {
    bpm = whole;
    fit = wholeFit;
  } else bpm = Math.round(bpm * 10) / 10;
  const period = (fps * 60) / bpm;
  // Confidence: how far the beat stands out in the raw autocorrelation.
  let acMean = 0;
  let acCount = 0;
  for (let lag = minLag; lag < (fps * 60) / 50; lag += 1) {
    acMean += ac[lag];
    acCount += 1;
  }
  acMean /= Math.max(1, acCount);
  const confidence = Math.max(0, Math.min(1, (Math.max(acAt(period), acAt(period * 2)) / Math.max(1e-12, acMean) - 1.15) / 1.5));
  // Downbeat: chords usually change on beat 1 and the kick usually lands there.
  const span = Math.max(1, Math.round(period));
  const average = (from: number, to: number, out: Float64Array) => {
    out.fill(0);
    const a = Math.max(0, Math.floor(from));
    const b = Math.min(all.length, Math.floor(to));
    for (let f = a; f < b; f += 1) for (let k = 0; k < bandCount; k += 1) out[k] += bands[f * bandCount + k];
    const n = Math.max(1, b - a);
    for (let k = 0; k < bandCount; k += 1) out[k] /= n;
  };
  const before = new Float64Array(bandCount);
  const after = new Float64Array(bandCount);
  const novelty = (x: number) => {
    average(x - span, x, before);
    average(x, x + span, after);
    // 1 - cosine similarity of the chroma before and after: big when the chord changes.
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let k = 0; k < bandCount; k += 1) {
      dot += before[k] * after[k];
      na += before[k] * before[k];
      nb += after[k] * after[k];
    }
    return na > 0 && nb > 0 ? 1 - dot / Math.sqrt(na * nb) : 0;
  };
  const scores = new Float64Array(beatsPerBar);
  const lowScores = new Float64Array(beatsPerBar);
  for (let beat = 0; beat < beatsPerBar; beat += 1) {
    for (let x = fit.phase + beat * period; x < all.length - span; x += period * beatsPerBar) {
      if (x < span) continue;
      scores[beat] += novelty(x);
      lowScores[beat] += at(low, x);
    }
  }
  const norm = (list: Float64Array) => {
    const max = Math.max(...list);
    return Array.from(list, (value) => (max > 0 ? value / max : 0));
  };
  const harmonic = norm(scores);
  const kick = norm(lowScores);
  let downbeat = 0;
  let downScore = -Infinity;
  for (let beat = 0; beat < beatsPerBar; beat += 1) {
    const score = harmonic[beat] + 0.3 * kick[beat];
    if (score > downScore) {
      downScore = score;
      downbeat = beat;
    }
  }
  return { bpm, confidence, firstDownbeat: (fit.phase + downbeat * period + SIZE / 2 / HOP) / fps };
}
/** Where to put a clip so its first downbeat lands on a bar line, at or after `from` seconds. */
export function alignedStart(firstDownbeat: number, barSeconds: number, from = 0) {
  const bars = Math.ceil((from + firstDownbeat) / barSeconds - 1e-6);
  return Math.max(0, bars * barSeconds - firstDownbeat);
}
