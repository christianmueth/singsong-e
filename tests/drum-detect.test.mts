/**
 * Tests for the drum-hit detector behind "Convert to notes" on drum tracks and stems. A synthetic
 * kit (a kick with a beater click, a snare with shell and wires, a hi-hat) is mixed into one track
 * and split with the same filters the browser uses, so the bands carry the same bleed a real
 * stem has. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const drums = await import("../lib/timeline/drum-detect");
const RATE = drums.DRUM_RATE;

// A seeded random source so the noise is the same every run.
function noise(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  };
}

/** A biquad as the Web Audio API defines it (lowpass and highpass Q in dB). */
function biquad(input: Float32Array, type: BiquadFilterType, frequency: number, qDb = 0.7) {
  const q = Math.pow(10, qDb / 20);
  const w = (2 * Math.PI * frequency) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const [b0, b1, b2] = type === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  const [a0, a1, a2] = [1 + alpha, -2 * cos, 1 - alpha];
  const out = new Float32Array(input.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y;
    [x2, x1, y2, y1] = [x1, x, y1, y];
  }
  return out;
}

function split(mix: Float32Array): import("../lib/timeline/drum-detect").DrumBands {
  const run = (filters: [BiquadFilterType, number][]) => filters.reduce((signal, [type, frequency]) => biquad(signal, type, frequency), mix);
  return { sub: run(drums.BAND_FILTERS.sub), body: run(drums.BAND_FILTERS.body), crack: run(drums.BAND_FILTERS.crack), air: run(drums.BAND_FILTERS.air) };
}

/** Adds a decaying sine (frequency > 0) or noise (0) to `into` at `time`; `bright` high-passes the noise. */
function add(into: Float32Array, time: number, frequency: number, gain: number, decay: number, random: () => number, bright = false) {
  const start = Math.round(time * RATE);
  const length = Math.round(decay * 6 * RATE);
  const part = new Float32Array(length);
  for (let i = 0; i < length; i++) part[i] = frequency > 0 ? Math.sin(2 * Math.PI * frequency * (i / RATE)) : random();
  const shaped = bright ? biquad(biquad(part, "highpass", 6000), "highpass", 6000) : part;
  for (let i = 0; i < length && start + i < into.length; i++) into[start + i] += gain * shaped[i] * Math.exp(-i / RATE / decay);
}

const kick = (mix: Float32Array, time: number, random: () => number) => {
  add(mix, time, 55, 0.8, 0.09, random);
  add(mix, time, 110, 0.25, 0.05, random);
  add(mix, time, 0, 0.08, 0.003, random); // beater click
};
const snare = (mix: Float32Array, time: number, random: () => number) => {
  add(mix, time, 200, 0.45, 0.04, random); // shell
  add(mix, time, 0, 0.35, 0.06, random); // wires (broadband)
};
const hat = (mix: Float32Array, time: number, random: () => number) => add(mix, time, 0, 0.35, 0.02, random, true);

/** Two bars of a beat at 120 BPM: kick on 1 and 3, snare on 2 and 4, hats on the off-beat 8ths. */
function beat(options: { hatsOnBeats?: boolean; hiss?: number; bassAt?: number } = {}) {
  const mix = new Float32Array(Math.round(4.3 * RATE));
  const random = noise(11);
  const truth = { kick: [] as number[], snare: [] as number[], hat: [] as number[] };
  for (let bar = 0; bar < 2; bar++) {
    for (let eighth = 0; eighth < 8; eighth++) {
      const time = 0.1 + bar * 2 + eighth * 0.25;
      if (eighth === 0 || eighth === 4) {
        kick(mix, time, random);
        truth.kick.push(time);
      }
      if (eighth === 2 || eighth === 6) {
        snare(mix, time, random);
        truth.snare.push(time);
      }
      if (eighth % 2 === 1 || (options.hatsOnBeats && (eighth === 0 || eighth === 4))) {
        hat(mix, time, random);
        truth.hat.push(time);
      }
    }
  }
  if (options.bassAt !== undefined) {
    const start = Math.round(options.bassAt * RATE);
    for (let i = 0; i < 0.4 * RATE; i++) mix[start + i] += 0.6 * Math.min(1, i / (0.01 * RATE)) * Math.sin((2 * Math.PI * 60 * i) / RATE);
  }
  if (options.hiss) for (let i = 0; i < mix.length; i++) mix[i] += options.hiss * random();
  return { bands: split(mix), truth };
}

function check(bands: import("../lib/timeline/drum-detect").DrumBands, truth: Record<"kick" | "snare" | "hat", number[]>) {
  const hits = drums.detectDrumHits(bands);
  const pitch = { kick: drums.KICK, snare: drums.SNARE, hat: drums.HAT };
  for (const kind of ["kick", "snare", "hat"] as const) {
    const found = hits.filter((hit) => hit.pitch === pitch[kind]).map((hit) => hit.time);
    const label = `${kind}: found ${found.map((t) => t.toFixed(2)).join(",")} / expected ${truth[kind].map((t) => t.toFixed(2)).join(",")}`;
    assert.equal(found.length, truth[kind].length, label);
    for (const time of truth[kind]) assert.ok(found.some((hit) => Math.abs(hit - time) <= 0.03), label);
  }
  return hits;
}

test("finds each kick, snare and hi-hat of a mixed beat, on time, without mixing them up", () => {
  const { bands, truth } = beat();
  check(bands, truth);
});

test("a hi-hat played with a kick is kept as both", () => {
  const { bands, truth } = beat({ hatsOnBeats: true });
  check(bands, truth);
});

test("a quiet hiss under the beat adds no hits", () => {
  const { bands, truth } = beat({ hiss: 0.002 });
  check(bands, truth);
});

test("silence gives no hits", () => {
  const silent = new Float32Array(RATE * 2);
  assert.deepEqual(drums.detectDrumHits({ sub: silent, body: silent, crack: silent, air: silent }), []);
});

test("a tuned thump without a snare's crack is a tom, at the right height, even with a hi-hat ringing", () => {
  const mix = new Float32Array(Math.round(3.3 * RATE));
  const random = noise(3);
  // A kick, then toms low to high (the last with a hi-hat just before it), then a snare and a kick.
  kick(mix, 0.1, random);
  for (const [time, frequency] of [[0.6, 135], [1.1, 170], [1.6, 230]]) add(mix, time, frequency, 0.6, 0.08, random);
  hat(mix, 1.585, random);
  snare(mix, 2.1, random);
  kick(mix, 2.6, random);
  const hits = drums.detectDrumHits(split(mix));
  const summary = hits.map((hit) => `${hit.time.toFixed(3)}:${hit.pitch}`).join(" ");
  const at = (time: number) => hits.filter((hit) => Math.abs(hit.time - time) < 0.03 && hit.pitch !== drums.HAT).map((hit) => hit.pitch);
  assert.deepEqual(at(0.1), [drums.KICK], summary);
  assert.deepEqual(at(0.6), [drums.LOW_TOM], summary);
  assert.deepEqual(at(1.1), [drums.MID_TOM], summary);
  assert.deepEqual(at(1.6), [drums.HIGH_TOM], summary);
  assert.deepEqual(at(2.1), [drums.SNARE], summary);
  assert.deepEqual(at(2.6), [drums.KICK], summary);
});

test("hit times are exact to a few milliseconds, kicks included", () => {
  const { bands, truth } = beat({ hatsOnBeats: true });
  const hits = drums.detectDrumHits(bands);
  const pitch = { kick: drums.KICK, snare: drums.SNARE, hat: drums.HAT };
  for (const kind of ["kick", "snare", "hat"] as const) {
    for (const time of truth[kind]) {
      const nearest = Math.min(...hits.filter((hit) => hit.pitch === pitch[kind]).map((hit) => Math.abs(hit.time - time)));
      assert.ok(nearest <= 0.008, `${kind} at ${time}: off by ${(nearest * 1000).toFixed(1)} ms`);
    }
  }
});

test("a bass note that leaked into the drum stem is not a kick", () => {
  // A held 60 Hz note with a soft start, on a 1/16 step where no drum plays.
  const { bands, truth } = beat({ bassAt: 1.475 });
  check(bands, truth);
});

test("hits become drum notes on the song's own 1/16 grid, lined up with the audio", () => {
  const { bands } = beat();
  const notes = drums.drumNotes(drums.detectDrumHits(bands), 120);
  // The beat starts 0.1 s (beat 0.2) into the clip, off the project's grid: the notes stay with it.
  const near = (list: number[], expected: number[]) => list.length === expected.length && list.every((value, i) => Math.abs(value - expected[i]) < 0.02);
  const kicks = notes.filter((note) => note.pitch === drums.KICK).map((note) => note.start);
  const snares = notes.filter((note) => note.pitch === drums.SNARE).map((note) => note.start);
  assert.ok(near(kicks, [0.2, 2.2, 4.2, 6.2]), `kicks ${kicks}`);
  assert.ok(near(snares, [1.2, 3.2, 5.2, 7.2]), `snares ${snares}`);
  // Snapped: every note sits the same distance off the project grid (to within a millisecond).
  const offsets = notes.map((note) => ((note.start % 0.25) + 0.25) % 0.25);
  assert.ok(Math.max(...offsets) - Math.min(...offsets) < 0.002, offsets.join(","));
  assert.equal(notes.filter((note) => note.pitch === drums.HAT).length, 8);
  for (const note of notes) {
    assert.ok(note.velocity >= 30 && note.velocity <= 127);
    assert.equal(note.length, 0.25);
  }
});

test("notes land exactly on the project's grid when the song's beat is on it", () => {
  const hits = Array.from({ length: 16 }, (_, i) => ({ time: i * 0.25 + 0.005 * ((i % 3) - 1), pitch: i % 2 ? drums.HAT : drums.KICK, strength: 0.8 }));
  for (const note of drums.drumNotes(hits, 120)) assert.equal(note.start % 0.25, 0, `${note.start}`);
});

test("hits that don't follow the project's tempo keep their real time", () => {
  // An 84 BPM beat in a 120 BPM project: snapping to the project's grid would move the notes off the audio.
  const hits = Array.from({ length: 16 }, (_, i) => ({ time: 0.05 + (i * 60) / 84 / 2, pitch: i % 2 ? drums.HAT : drums.KICK, strength: 0.8 }));
  const notes = drums.drumNotes(hits, 120);
  assert.equal(notes.length, 16);
  notes.forEach((note, i) => assert.ok(Math.abs(note.start - hits[i].time * 2) < 1e-3, `${note.start} vs ${hits[i].time * 2}`));
});

test("two hits of one drum in the same grid step become one note, the louder", () => {
  const notes = drums.drumNotes(
    [
      { time: 0.5, pitch: drums.SNARE, strength: 0.2 },
      { time: 0.51, pitch: drums.SNARE, strength: 0.9 },
    ],
    120,
  );
  assert.equal(notes.length, 1);
  assert.equal(notes[0].velocity, Math.round(50 + 0.9 * 75));
});

test("drum tracks and stems are recognised by name", () => {
  for (const name of ["Drums", "Drums Produced: Eternal Embrace", "Percussion", "808 beat", "Hi-hats", "Kick", "Drum kit"]) assert.ok(drums.isDrumSource(name), name);
  for (const name of ["Vocals", "Bass", "Other", "Melody", "Strings", "Track 7", "Drumstick lullaby"]) assert.ok(!drums.isDrumSource(name), name);
});
