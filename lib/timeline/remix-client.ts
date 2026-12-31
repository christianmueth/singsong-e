/**
 * Remix, the studio's side: the clip goes up to the app's storage, the music model on RunPod remixes
 * it, and the result comes back as audio. The server deletes the uploaded clip when the job ends.
 */
import { put } from "@vercel/blob/client";
import type { Clip } from "./model";
import type { Closeness, RemixKind } from "./remix-shared";
import { clipAsWav } from "./stems";

export type RemixOptions = {
  kind: RemixKind;
  closeness: Closeness;
  style: string;
  vocals: boolean;
  lyrics: string;
  title: string;
  tempo: number;
  beatsPerBar: number;
  key: string;
};

const POLL_MS = 4000;
/** A worker that scaled to zero loads the model first: allow up to 25 minutes, inside RunPod's 30. */
const PATIENCE_MS = 25 * 60 * 1000;

let current: AbortController | null = null;

export function cancelRemix() {
  current?.abort();
}

async function api<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T & { ok: boolean; error?: string }> {
  const response = await fetch("/api/workspace/produce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = (await response.json().catch(() => null)) as (T & { ok: boolean; error?: string }) | null;
  if (!data) throw new Error("The music studio didn't answer. Try again.");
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

/** Remixes the audible part of a clip; `onStep` gets a line of progress to show. Returns the remix's audio. */
export async function remixClip(buffer: AudioBuffer, clip: Clip, options: RemixOptions, decode: (data: ArrayBuffer) => Promise<AudioBuffer>, onStep: (text: string) => void) {
  current?.abort();
  const controller = new AbortController();
  current = controller;
  const signal = controller.signal;
  let ticket: string | null = null;
  let job: string | null = null;
  try {
    onStep("Preparing the clip");
    const wav = await clipAsWav(buffer, clip);
    const upload = await api<{ ticket?: string; pathname?: string; token?: string }>({ mode: "remix-upload", bytes: wav.size }, signal);
    if (!upload.ok || !upload.ticket || !upload.pathname || !upload.token) throw new Error(upload.error ?? "The upload couldn't be prepared. Try again.");
    ticket = upload.ticket;
    const stored = await put(upload.pathname, wav, {
      access: "public",
      token: upload.token,
      contentType: "audio/wav",
      abortSignal: signal,
      onUploadProgress: ({ loaded, total }) => onStep(`Uploading the clip (${Math.round((100 * loaded) / (total || wav.size))}%)`),
    });
    onStep("Sending it to the music studio");
    const start = await api<{ job?: string }>({ mode: "remix-start", ticket, url: stored.url, remix: { ...options, seconds: clip.duration } }, signal);
    if (!start.ok || !start.job) throw new Error(start.error ?? "The music model couldn't be reached. Try again in a moment.");
    job = start.job;
    const began = Date.now();
    const clock = () => {
      const seconds = Math.round((Date.now() - began) / 1000);
      return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    };
    let shown = "queued";
    let audioUrl = "";
    while (!audioUrl) {
      if (Date.now() - began > PATIENCE_MS) throw new Error("The music studio is taking too long. Try again later.");
      onStep(shown === "initializing" ? `Starting the music studio, can take a few minutes (${clock()})` : shown === "generating" ? `Remixing (${clock()})` : `Waiting for the music studio (${clock()})`);
      await wait(POLL_MS, signal);
      const answer = await api<{ status?: string; audioUrl?: string; retrying?: boolean }>({ mode: "status", job }, signal).catch((error) => {
        if (error instanceof DOMException) throw error;
        return null; // a dropped check: ask again
      });
      if (!answer) continue;
      if (!answer.ok) throw new Error(answer.error ?? "The music model stopped. Try again.");
      if (answer.status === "failed") throw new Error(answer.error ?? "The remix couldn't be made. Try again.");
      if (answer.status === "done" && answer.audioUrl) audioUrl = answer.audioUrl;
      else if (answer.status && !answer.retrying) shown = answer.status === "running" ? "generating" : answer.status;
    }
    onStep("Bringing the remix into your studio");
    const download = await fetch(audioUrl, { signal });
    if (!download.ok) throw new Error("The remix couldn't be downloaded. Try again.");
    return await decode(await download.arrayBuffer());
  } catch (error) {
    if (job) void api({ mode: "cancel", job }).catch(() => undefined);
    else if (ticket) void api({ mode: "remix-cancel", ticket }).catch(() => undefined);
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    throw error;
  } finally {
    if (current === controller) current = null;
  }
}
