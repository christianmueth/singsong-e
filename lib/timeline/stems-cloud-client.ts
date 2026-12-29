/**
 * Stem splitting on a cloud GPU, the studio's side: the clip is uploaded to the app's storage, a
 * RunPod worker splits it (Demucs), and the four stems come back as MP3s. Nothing heavy runs on
 * this computer. The server deletes the clip and the stems once they are in the studio.
 */
import { put } from "@vercel/blob/client";
import type { Clip } from "./model";
import { clipAsWav, STEMS, type SplitStatus } from "./stems";

const POLL_MS = 4000;
/** A worker that has scaled to zero starts in a minute or two; allow well beyond that. */
const PATIENCE_MS = 20 * 60 * 1000;

let current: AbortController | null = null;

/** Stops a running cloud split (the server cancels the job and deletes what was uploaded). */
export function cancelCloudSplit() {
  current?.abort();
}

async function api<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T & { ok: boolean; error?: string }> {
  const response = await fetch("/api/workspace/stems", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = (await response.json().catch(() => null)) as (T & { ok: boolean; error?: string }) | null;
  if (!data) throw new Error("The stem studio didn't answer. Try again.");
  return data;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    });
  });

/**
 * Splits the audible part of a clip in the cloud; same result as the in-browser splitter:
 * the stems that aren't silent, as audio buffers.
 */
export async function splitInCloud(buffer: AudioBuffer, clip: Clip, decode: (data: ArrayBuffer) => Promise<AudioBuffer>, onStatus: (status: SplitStatus) => void) {
  current?.abort();
  const controller = new AbortController();
  current = controller;
  const signal = controller.signal;
  let ticket: string | null = null;
  let job: string | null = null;
  try {
    onStatus({ phase: "resampling" });
    const wav = await clipAsWav(buffer, clip);
    const upload = await api<{ ticket?: string; pathname?: string; token?: string }>({ mode: "upload", bytes: wav.size }, signal);
    if (!upload.ok || !upload.ticket || !upload.pathname || !upload.token) throw new Error(upload.error ?? "The upload couldn't be prepared. Try again.");
    ticket = upload.ticket;
    onStatus({ phase: "uploading", loaded: 0, total: wav.size });
    const stored = await put(upload.pathname, wav, {
      access: "public",
      token: upload.token,
      contentType: "audio/wav",
      abortSignal: signal,
      onUploadProgress: ({ loaded, total }) => onStatus({ phase: "uploading", loaded, total: total || wav.size }),
    });
    const start = await api<{ job?: string }>({ mode: "start", ticket, url: stored.url }, signal);
    if (!start.ok || !start.job) throw new Error(start.error ?? "The stem studio couldn't be reached. Try again.");
    job = start.job;
    const began = Date.now();
    let state: "queued" | "initializing" | "generating" = "queued";
    let stems: { name: string; url: string; peak: number }[] = [];
    for (;;) {
      if (Date.now() - began > PATIENCE_MS) throw new Error("The stem studio is taking too long. Try again later.");
      onStatus({ phase: "cloud", state, seconds: Math.round((Date.now() - began) / 1000) });
      await wait(POLL_MS, signal);
      const answer = await api<{ status?: string; stems?: { name: string; url: string; peak: number }[]; retrying?: boolean }>({ mode: "status", job }, signal).catch((error) => {
        if (error instanceof DOMException) throw error;
        return null; // a dropped check: ask again
      });
      if (!answer) continue;
      if (!answer.ok) throw new Error(answer.error ?? "The stem studio stopped. Try again.");
      if (answer.status === "failed") throw new Error(answer.error ?? "The stems couldn't be made. Try again.");
      if (answer.status === "done" && answer.stems) {
        stems = answer.stems;
        break;
      }
      if (!answer.retrying && (answer.status === "queued" || answer.status === "initializing" || answer.status === "generating")) state = answer.status;
    }
    onStatus({ phase: "fetching" });
    const result: { key: (typeof STEMS)[number]["key"]; label: string; buffer: AudioBuffer }[] = [];
    for (const stem of STEMS) {
      const found = stems.find((item) => item.name === stem.key);
      // Silent stems (no vocals in an instrumental, say) are left out, as in the browser splitter.
      if (!found || found.peak < 0.003) continue;
      const response = await fetch(found.url, { signal });
      if (!response.ok) throw new Error("The stems couldn't be downloaded. Try again.");
      result.push({ ...stem, buffer: await decode(await response.arrayBuffer()) });
    }
    // The stems are in the studio now: the copies in storage go.
    void api({ mode: "cleanup", job }).catch(() => undefined);
    return result;
  } catch (error) {
    if (ticket || job) void api({ mode: "cancel", ticket: job ? undefined : ticket, job: job ?? undefined }).catch(() => undefined);
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    throw error;
  } finally {
    if (current === controller) current = null;
  }
}
