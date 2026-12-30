/// <reference lib="webworker" />
/**
 * Turns audio into notes with Spotify's Basic Pitch (Apache-2.0), off the main thread.
 * Input: mono audio at 22050 Hz. Output: notes in seconds.
 */
import "./worker-window";
import * as tf from "@tensorflow/tfjs";
import { addPitchBendsToNoteEvents, BasicPitch, noteFramesToTime, outputToNotesPoly } from "@spotify/basic-pitch";
import type { TranscribeBackend, TranscribeMessage, TranscribeRequest } from "./transcribe-shared";

const post = (message: TranscribeMessage) => (self as unknown as Worker).postMessage(message);
let model: BasicPitch | null = null;
let modelBackend: TranscribeBackend | null = null;
let currentJob = 0;
// Errors thrown outside the job's own try/catch (inside TensorFlow.js callbacks) still end the job.
const failCurrent = (message: string) => {
  if (currentJob) post({ type: "error", id: currentJob, message });
};
self.addEventListener("unhandledrejection", (event) => failCurrent(event.reason instanceof Error ? event.reason.message : String(event.reason)));
self.addEventListener("error", (event) => failCurrent(event.message));

async function ready(backend: TranscribeBackend) {
  if (model && modelBackend === backend) return model;
  // WebGL (the graphics card) is faster; the processor is used where it isn't available in a
  // worker, or when asked for because the graphics card gave out.
  let usable = false;
  if (backend === "auto") {
    try {
      usable = await tf.setBackend("webgl");
    } catch {
      usable = false;
    }
  }
  if (!usable) await tf.setBackend("cpu");
  await tf.ready();
  modelBackend = backend;
  model = new BasicPitch(tf.loadGraphModel(new URL("/models/basic-pitch/model.json", self.location.origin).href));
  await model.model;
  return model;
}

self.onmessage = async (event: MessageEvent<TranscribeRequest>) => {
  const { id, samples, mode, backend = "auto" } = event.data;
  currentJob = id;
  try {
    post({ type: "status", id, text: backend === "cpu" ? "Loading the note model (without the graphics card)" : "Loading the note model" });
    const basicPitch = await ready(backend);
    const frames: number[][] = [];
    const onsets: number[][] = [];
    const contours: number[][] = [];
    await basicPitch.evaluateModel(
      samples,
      (f, o, c) => {
        frames.push(...f);
        onsets.push(...o);
        contours.push(...c);
      },
      (percent) => post({ type: "progress", id, percent }),
    );
    // Melody and bass: one note at a time, within the instrument's range.
    const melody = mode !== "chords";
    const maxFreq = mode === "bass" ? 420 : null;
    const minFreq = mode === "bass" ? 30 : mode === "melody" ? 70 : null;
    const events = outputToNotesPoly(frames, onsets, melody ? 0.5 : 0.45, melody ? 0.3 : 0.3, 11, true, maxFreq, minFreq, true);
    const notes = noteFramesToTime(addPitchBendsToNoteEvents(contours, events));
    post({ type: "done", id, notes: notes.map((note) => ({ start: note.startTimeSeconds, duration: note.durationSeconds, pitch: note.pitchMidi, amplitude: note.amplitude })) });
  } catch (error) {
    post({ type: "error", id, message: error instanceof Error ? error.message : String(error) });
  }
};
