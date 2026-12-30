/** Deleting a track with its clips, and telling a graphics-card failure of the note detector apart. */
import { test } from "node:test";
import assert from "node:assert/strict";

const model = await import("../lib/timeline/model");
const shared = await import("../lib/timeline/transcribe-shared");

const clip = (id: string, trackId: string) => ({ id, trackId, bufferId: "b", name: id, start: 0, offset: 0, duration: 2, fadeIn: 0, fadeOut: 0 });

test("deleting a track takes its clips with it and keeps the rest", () => {
  const base = model.createProject();
  const project = { ...base, clips: [clip("a", "track-1"), clip("b", "track-2"), clip("c", "track-1")] };
  const next = model.deleteTrack(project, "track-1");
  assert.equal(next.tracks.length, project.tracks.length - 1);
  assert.ok(!next.tracks.some((track) => track.id === "track-1"));
  assert.deepEqual(next.clips.map((item) => item.id), ["b"]);
  assert.equal(model.deleteTrack(project, "nope"), project, "an unknown track changes nothing");
});

test("deleting the only track leaves a fresh empty one with a new id", () => {
  const base = model.createProject();
  const one = { ...base, tracks: [base.tracks[0]], clips: [clip("a", "track-1")] };
  const next = model.deleteTrack(one, "track-1");
  assert.equal(next.tracks.length, 1);
  assert.equal(next.tracks[0].id, "track-2");
  assert.equal(next.clips.length, 0);
});

test("sketch parts on a deleted track are dropped, so a full song doesn't write onto it", () => {
  const base = model.createProject();
  const part = (role: "drums" | "bass", trackId: string) => ({ role, instrument: "piano" as never, trackId, notes: [] });
  const sketch = { plan: { title: "t", tempo: 100, key: "C", chords: [], feel: "" }, startBar: 0, parts: [part("drums", "track-1"), part("bass", "track-2")], clipIds: ["a", "b"] };
  const project = { ...base, clips: [clip("a", "track-1"), clip("b", "track-2")], sketch };
  const next = model.deleteTrack(project, "track-1");
  assert.deepEqual(next.sketch?.parts.map((item) => item.role), ["bass"]);
  assert.deepEqual(next.sketch?.clipIds, ["b"]);
  const none = model.deleteTrack(next, "track-2");
  assert.ok(!("sketch" in none), "no parts left: no sketch");
});

test("a dead or GPU-failing note detector is retried without the graphics card; ordinary failures aren't", () => {
  for (const message of ["", "The note detector stopped unexpectedly.", "WebGL context lost", "Failed to compile fragment shader.", "The note detector stopped responding. Try a shorter clip.", "Unable to create WebGLTexture"]) {
    assert.ok(shared.isGpuFailure(message), message);
  }
  for (const message of ["Failed to fetch", "The clip is too long"]) assert.ok(!shared.isGpuFailure(message), message);
});

test("producing keeps only the produced audio: the written parts and their emptied tracks go", () => {
  const base = model.createProject();
  const sketch = { plan: { title: "T", tempo: 120, key: "C", chords: [], feel: "" }, startBar: 1, parts: [{ role: "drums" as const, instrument: "drums", trackId: "track-1", notes: [] }, { role: "bass" as const, instrument: "bass", trackId: "track-2", notes: [] }], clipIds: ["s1", "s2", "s3"], full: "instrumental" as const };
  const tracks = base.tracks.map((track) => (track.id === "track-6" ? { ...track, name: "Produced (AI)" } : track));
  const produced = { ...clip("p", "track-6"), name: "Produced: T" };
  // A song produced by the earlier version: the written parts are still there next to the audio.
  const project = { ...base, tracks, sketch, clips: [clip("s1", "track-1"), clip("s2", "track-2"), clip("s3", "track-5"), clip("mine", "track-2"), produced] };
  assert.equal(model.leftoverProduced(project)?.id, "p");
  const next = model.dropWrittenParts(project);
  assert.deepEqual(next.clips.map((item) => item.id).sort(), ["mine", "p"]);
  assert.ok(!next.tracks.some((track) => track.id === "track-1" || track.id === "track-5"), "emptied song tracks are removed");
  assert.ok(next.tracks.some((track) => track.id === "track-2"), "a track with someone's own clip stays");
  assert.deepEqual(next.sketch?.clipIds, []);
  assert.equal(model.leftoverProduced(next), null, "nothing left over once the parts are gone");
  assert.equal(model.leftoverProduced({ ...project, clips: project.clips.filter((item) => item.id !== "p") }), null, "no produced audio: nothing to offer");
});
