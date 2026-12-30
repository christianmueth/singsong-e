/** Runs note detection on a clip's audio in a worker. The audio never leaves the computer. */
import type { Clip } from "./model";
import { isGpuFailure, TRANSCRIBE_RATE, type RawNote, type TranscribeBackend, type TranscribeMessage, type TranscribeMode } from "./transcribe-shared";

let worker: Worker | null = null;
let jobId = 0;
// Once the graphics card has given out, the processor is used from then on (remembered).
const CPU_ONLY_KEY = "singsong-e:notes-cpu-only";
let cpuOnly = false;
try {
  cpuOnly = typeof localStorage !== "undefined" && localStorage.getItem(CPU_ONLY_KEY) === "1";
} catch {
  cpuOnly = false;
}

/** The clip's audio, mixed to mono at 22050 Hz (what the model expects). */
async function toModelFormat(buffer: AudioBuffer, offset: number, duration: number) {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(duration * TRANSCRIBE_RATE)), TRANSCRIBE_RATE);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, offset, duration);
  return (await offline.startRendering()).getChannelData(0);
}

/** Notes heard in a clip, in seconds from the clip's start. */
export async function transcribeClip(buffer: AudioBuffer, clip: Clip, mode: TranscribeMode, onProgress: (text: string) => void): Promise<RawNote[]> {
  onProgress("Preparing the audio");
  const samples = await toModelFormat(buffer, clip.offset, clip.duration);
  if (cpuOnly) return run(samples, mode, "cpu", onProgress);
  try {
    // A copy goes to the worker, so the audio is still here for a second try.
    return await run(samples.slice(), mode, "auto", onProgress);
  } catch (error) {
    if (!isGpuFailure(error instanceof Error ? error.message : String(error))) throw error;
    cpuOnly = true;
    try {
      localStorage.setItem(CPU_ONLY_KEY, "1");
    } catch {
      // Private browsing: remembered for this visit only.
    }
    onProgress("The graphics card stopped, trying again without it");
    return run(samples, mode, "cpu", onProgress);
  }
}

function stop(active: Worker) {
  active.terminate();
  if (worker === active) worker = null;
}

function run(samples: Float32Array, mode: TranscribeMode, backend: TranscribeBackend, onProgress: (text: string) => void): Promise<RawNote[]> {
  if (!worker) worker = new Worker(new URL("./transcribe.worker.ts", import.meta.url), { type: "module" });
  const active = worker;
  const id = ++jobId;
  return new Promise<RawNote[]>((resolve, reject) => {
    // If the worker goes quiet for two minutes, stop it rather than waiting forever.
    let watchdog = 0;
    const arm = () => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        cleanup();
        stop(active);
        reject(new Error("The note detector stopped responding. Try a shorter clip."));
      }, 120_000);
    };
    arm();
    const cleanup = () => {
      window.clearTimeout(watchdog);
      active.removeEventListener("message", onMessage);
      active.removeEventListener("error", onError);
    };
    const onMessage = (event: MessageEvent<TranscribeMessage>) => {
      const message = event.data;
      if (message.id !== id) return;
      arm();
      if (message.type === "status") onProgress(message.text);
      else if (message.type === "progress") onProgress(`Listening for notes: ${Math.round(message.percent * 100)}%`);
      else if (message.type === "done") {
        cleanup();
        resolve(message.notes);
      } else {
        cleanup();
        // A crashed model is not reused.
        stop(active);
        reject(new Error(message.message));
      }
    };
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      cleanup();
      stop(active);
      reject(new Error(event.message || "The note detector stopped unexpectedly."));
    };
    active.addEventListener("message", onMessage);
    active.addEventListener("error", onError);
    active.postMessage({ type: "run", id, samples, mode, backend }, [samples.buffer]);
  });
}
