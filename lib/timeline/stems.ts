import { addClip, clipEnd, newId, updateTrack, type Clip, type Project } from "./model";
import { MODEL_CACHE, MODEL_RATE, MODEL_URL, type StemName, type WorkerOut } from "./stems-shared";

export { MODEL_MB } from "./stems-shared";

/** Longest stretch of audio one split handles, to keep memory in check. */
export const MAX_SPLIT_SECONDS = 10 * 60;

export const STEMS: { key: StemName; label: string }[] = [
  { key: "vocals", label: "Vocals" },
  { key: "drums", label: "Drums" },
  { key: "bass", label: "Bass" },
  { key: "other", label: "Other" },
];

export type SplitStatus =
  | { phase: "download"; loaded: number; total: number }
  | { phase: "loading" | "preparing" | "resampling" }
  | { phase: "separating"; done: number; total: number; backend: "webgpu" | "wasm" | null }
  // Splitting on a cloud GPU (see stems-cloud-client.ts):
  | { phase: "uploading"; loaded: number; total: number }
  | { phase: "cloud"; state: "queued" | "initializing" | "generating"; seconds: number }
  | { phase: "fetching" };

let worker: Worker | null = null;
let jobId = 0;

/** Whether the model is already in this browser's cache, so no download is needed. */
export async function modelCached() {
  try {
    const cache = await caches.open(MODEL_CACHE);
    return Boolean(await cache.match(MODEL_URL));
  } catch {
    return false;
  }
}

/** Stops a running split. The model is loaded again on the next split. */
export function cancelSplit() {
  worker?.terminate();
  worker = null;
}

/** Renders part of a buffer as 44.1 kHz stereo, the format the model expects. */
async function toModelFormat(buffer: AudioBuffer, offset: number, duration: number) {
  const length = Math.max(1, Math.ceil(duration * MODEL_RATE));
  const offline = new OfflineAudioContext(2, length, MODEL_RATE);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, offset, duration);
  const rendered = await offline.startRendering();
  return { left: rendered.getChannelData(0).slice(), right: rendered.getChannelData(1).slice() };
}

/** The audible part of a clip as a 44.1 kHz stereo 16-bit WAV file, for the cloud stem splitter. */
export async function clipAsWav(buffer: AudioBuffer, clip: Clip): Promise<Blob> {
  const { left, right } = await toModelFormat(buffer, clip.offset, clip.duration);
  const frames = left.length;
  const out = new DataView(new ArrayBuffer(44 + frames * 4));
  const text = (at: number, value: string) => [...value].forEach((char, index) => out.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF");
  out.setUint32(4, 36 + frames * 4, true);
  text(8, "WAVE");
  text(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // PCM
  out.setUint16(22, 2, true); // stereo
  out.setUint32(24, MODEL_RATE, true);
  out.setUint32(28, MODEL_RATE * 4, true);
  out.setUint16(32, 4, true);
  out.setUint16(34, 16, true);
  text(36, "data");
  out.setUint32(40, frames * 4, true);
  for (let i = 0, at = 44; i < frames; i += 1, at += 4) {
    out.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(left[i] * 32767))), true);
    out.setInt16(at + 2, Math.max(-32768, Math.min(32767, Math.round(right[i] * 32767))), true);
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}

/**
 * Splits the audible part of a clip into vocals, drums, bass and other, as 44.1 kHz stereo buffers.
 * Stems that come out silent are left out.
 */
export async function splitClipAudio(buffer: AudioBuffer, clip: Clip, onStatus: (status: SplitStatus) => void) {
  onStatus({ phase: "resampling" });
  const { left, right } = await toModelFormat(buffer, clip.offset, clip.duration);
  if (!worker) worker = new Worker(new URL("./stems.worker.ts", import.meta.url), { type: "module" });
  const active = worker;
  const id = ++jobId;
  const stems = await new Promise<Record<StemName, { left: Float32Array; right: Float32Array }>>((resolve, reject) => {
    let backend: "webgpu" | "wasm" | null = null;
    const onMessage = (event: MessageEvent<WorkerOut>) => {
      const message = event.data;
      if (message.type === "status") {
        if (message.phase === "download") onStatus({ phase: "download", loaded: message.loaded, total: message.total });
        else if (message.phase === "separating") {
          backend = message.backend;
          onStatus({ phase: "separating", done: 0, total: 0, backend });
        } else onStatus({ phase: message.phase });
      } else if (message.type === "progress") {
        onStatus({ phase: "separating", done: message.done, total: message.total, backend });
      } else if (message.id === id) {
        cleanup();
        if (message.type === "done") resolve(message.stems);
        else reject(new Error(message.message));
      }
    };
    const onError = () => {
      cleanup();
      cancelSplit();
      reject(new Error("The stem splitter stopped unexpectedly. The computer may be low on memory."));
    };
    const cleanup = () => {
      active.removeEventListener("message", onMessage);
      active.removeEventListener("error", onError);
      clearInterval(watch);
    };
    // A terminated worker sends nothing; notice it so the promise doesn't hang.
    const watch = setInterval(() => {
      if (worker !== active) {
        cleanup();
        reject(new DOMException("Cancelled", "AbortError"));
      }
    }, 250);
    active.addEventListener("message", onMessage);
    active.addEventListener("error", onError);
    active.postMessage({ type: "split", id, left, right }, [left.buffer, right.buffer]);
  });
  // Free the model's memory (several hundred MB) between splits; it reloads quickly from the cache.
  cancelSplit();

  const result: { key: StemName; label: string; buffer: AudioBuffer }[] = [];
  for (const stem of STEMS) {
    const data = stems[stem.key];
    let peak = 0;
    for (let i = 0; i < data.left.length; i += 1) {
      const level = Math.max(Math.abs(data.left[i]), Math.abs(data.right[i]));
      if (level > peak) peak = level;
    }
    if (peak < 0.003) continue;
    const out = new AudioBuffer({ length: data.left.length, numberOfChannels: 2, sampleRate: MODEL_RATE });
    out.copyToChannel(data.left as Float32Array<ArrayBuffer>, 0);
    out.copyToChannel(data.right as Float32Array<ArrayBuffer>, 1);
    result.push({ ...stem, buffer: out });
  }
  return result;
}

/** Tracks other than the clip's own that are free for the clip's whole time range, empty tracks first. */
export function freeTracksFor(project: Project, clip: Clip) {
  const end = clipEnd(clip);
  const used = (trackId: string) => project.clips.filter((other) => other.trackId === trackId);
  return project.tracks
    .filter((track) => track.id !== clip.trackId)
    .filter((track) => used(track.id).every((other) => clipEnd(other) <= clip.start || other.start >= end))
    .sort((a, b) => used(a.id).length - used(b.id).length);
}

/**
 * Places stems under the original clip on free tracks and mutes the original's track, as one edit.
 * The original clip is kept. Empty tracks are renamed after their stem.
 */
export function placeStems(project: Project, clip: Clip, stems: { label: string; bufferId: string; duration: number }[]) {
  const free = freeTracksFor(project, clip);
  if (free.length < stems.length) return null;
  let next = project;
  stems.forEach((stem, index) => {
    const track = free[index];
    if (!project.clips.some((other) => other.trackId === track.id)) next = updateTrack(next, track.id, { name: stem.label, mute: false, solo: false });
    next = addClip(next, {
      id: newId("clip"),
      trackId: track.id,
      bufferId: stem.bufferId,
      name: `${clip.name} · ${stem.label}`,
      start: clip.start,
      offset: 0,
      duration: stem.duration,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
    });
  });
  return updateTrack(next, clip.trackId, { mute: true, solo: false });
}
