/**
 * Eight synthesized loops for testing the engine without any files: drums, bass, chords, a lead and a
 * "sync check" click. Every part hits exactly on the beat, so if tracks drifted apart you would hear
 * flams (doubled hits) straight away.
 */

export type DemoPart = { name: string; data: Float32Array };

const NOTE = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
// A minor, F, C, G: one chord per bar.
const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [48, 52, 55],
  [55, 59, 62],
];
const BASS = [45, 41, 48, 43];

export function demoParts(sampleRate: number, tempo = 120, bars = 4, beatsPerBar = 4): DemoPart[] {
  const beat = 60 / tempo;
  const length = Math.round(bars * beatsPerBar * beat * sampleRate);
  const make = () => new Float32Array(length);
  let seed = 12345;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed / 0x7fffffff) * 2 - 1;
  };
  const at = (time: number) => Math.round(time * sampleRate);

  /** Adds a sound starting at `time`, generated sample by sample by `voice(t)` for `duration` seconds. */
  const add = (out: Float32Array, time: number, duration: number, voice: (t: number) => number) => {
    const start = at(time);
    const end = Math.min(out.length, start + at(duration));
    for (let i = start; i < end; i += 1) out[i] += voice((i - start) / sampleRate);
  };

  const kick = make();
  const snare = make();
  const hats = make();
  const shaker = make();
  const bass = make();
  const chords = make();
  const lead = make();
  const click = make();

  const totalBeats = bars * beatsPerBar;
  for (let b = 0; b < totalBeats; b += 1) {
    const time = b * beat;
    // Kick on every beat: a falling sine.
    add(kick, time, 0.4, (t) => Math.sin(2 * Math.PI * (45 * t + (75 / 18) * (1 - Math.exp(-18 * t)))) * Math.exp(-t * 9));
    // Snare on 2 and 4.
    if (b % beatsPerBar === 1 || b % beatsPerBar === 3) {
      add(snare, time, 0.25, (t) => (noise() * 0.7 + Math.sin(2 * Math.PI * 185 * t) * 0.5) * Math.exp(-t * 22));
    }
    // Sync check: a short high blip on every beat.
    add(click, time, 0.03, (t) => Math.sin(2 * Math.PI * 1000 * t) * Math.exp(-t * 120));
    for (let e = 0; e < 2; e += 1) {
      // Hi-hats on eighths: brightened noise.
      let last = 0;
      add(hats, time + (e * beat) / 2, 0.06, (t) => {
        const n = noise();
        const bright = n - last;
        last = n;
        return bright * 0.5 * Math.exp(-t * 70);
      });
    }
    for (let s = 0; s < 4; s += 1) {
      // Shaker on sixteenths, softer on the off-beats.
      add(shaker, time + (s * beat) / 4, 0.05, (t) => noise() * (s % 2 ? 0.18 : 0.3) * Math.exp(-t * 90));
    }
  }

  for (let bar = 0; bar < bars; bar += 1) {
    const barTime = bar * beatsPerBar * beat;
    const chord = CHORDS[bar % CHORDS.length];
    // Bass: eighth-note pulses on the root, a soft square-ish tone.
    const root = NOTE(BASS[bar % BASS.length]);
    for (let e = 0; e < beatsPerBar * 2; e += 1) {
      add(bass, barTime + (e * beat) / 2, beat / 2, (t) => (Math.sin(2 * Math.PI * root * t) + Math.sin(2 * Math.PI * root * 3 * t) / 3 + Math.sin(2 * Math.PI * root * 5 * t) / 5) * Math.min(1, t * 200) * Math.exp(-t * 6));
    }
    // Chords: a held pad with a slow attack.
    const barLength = beatsPerBar * beat;
    add(chords, barTime, barLength, (t) => chord.reduce((sum, note) => sum + Math.sin(2 * Math.PI * NOTE(note) * t), 0) * Math.min(1, t / 0.15) * Math.min(1, (barLength - t) / 0.08));
    // Lead: a sixteenth-note arpeggio one octave up.
    for (let s = 0; s < beatsPerBar * 4; s += 1) {
      const freq = NOTE(chord[s % 3] + 12 + (s % 6 >= 3 ? 12 : 0));
      add(lead, barTime + (s * beat) / 4, beat / 4, (t) => Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 14));
    }
  }

  const parts: DemoPart[] = [
    { name: "Kick", data: kick },
    { name: "Snare", data: snare },
    { name: "Hi-hats", data: hats },
    { name: "Shaker", data: shaker },
    { name: "Bass", data: bass },
    { name: "Chords", data: chords },
    { name: "Lead", data: lead },
    { name: "Sync click", data: click },
  ];
  for (const part of parts) normalize(part.data, part.name === "Sync click" ? 0.35 : 0.7);
  return parts;
}

function normalize(data: Float32Array, peak: number) {
  let max = 0;
  for (let i = 0; i < data.length; i += 1) max = Math.max(max, Math.abs(data[i]));
  if (max > 0) for (let i = 0; i < data.length; i += 1) data[i] = (data[i] / max) * peak;
}
