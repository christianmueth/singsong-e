/**
 * Stem splitting on a cloud GPU: the server side's pure parts (no HTTP calls here).
 *
 * The clip goes up to the app's Vercel Blob storage, a RunPod Serverless worker
 * (runpod/stems-worker, Demucs) splits it and uploads the four stems back to the same storage,
 * and the studio downloads them. Every upload uses a short-lived client token signed for exactly
 * one file, so neither the browser nor the worker ever holds the storage's own key.
 */
import { runpodConfig, type RunpodConfig } from "./runpod-produce";

export const CLOUD_STEMS = ["vocals", "drums", "bass", "other"] as const;
export type CloudStem = (typeof CLOUD_STEMS)[number];

/** Largest clip upload (bytes): ten minutes of 44.1 kHz stereo 16-bit WAV is about 106 MB. */
export const STEMS_MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
/** Largest stem file the worker may store (bytes): ten minutes at 192 kbps is about 15 MB. */
export const STEMS_MAX_STEM_BYTES = 40 * 1024 * 1024;
/** Upload tokens are valid this long: the clip's for the upload, the stems' for queue + split. */
export const INPUT_TOKEN_MS = 20 * 60 * 1000;
export const OUTPUT_TOKEN_MS = 45 * 60 * 1000;
/** RunPod job policy: a stem split takes well under a minute on a GPU once a worker is up. */
export const STEMS_POLICY = { executionTimeout: 10 * 60 * 1000, ttl: 30 * 60 * 1000 } as const;

export type StemsConfig = { runpod: RunpodConfig; blobToken: string; storeId: string };

/** RUNPOD_API_KEY + (RUNPOD_STEMS_ENDPOINT_ID, or RUNPOD_STEMS_SHARED=1 with RUNPOD_ENDPOINT_ID) + BLOB_READ_WRITE_TOKEN. */
export function stemsConfig(env: Record<string, string | undefined> = process.env): StemsConfig | null {
  // Its own endpoint, or (RUNPOD_STEMS_SHARED=1) the song endpoint running the combined studio
  // worker (runpod/studio-worker), which does both jobs.
  const shared = /^(1|true|yes)$/i.test(env.RUNPOD_STEMS_SHARED?.trim() ?? "");
  const runpod = runpodConfig(env, "RUNPOD_STEMS_ENDPOINT_ID") ?? (shared ? runpodConfig(env, "RUNPOD_ENDPOINT_ID") : null);
  const blobToken = env.BLOB_READ_WRITE_TOKEN?.trim();
  // A read-write token looks like vercel_blob_rw_<storeId>_<secret>.
  const storeId = blobToken?.split("_")[3];
  if (!runpod || !blobToken || !storeId || !/^[A-Za-z0-9]+$/.test(storeId)) return null;
  return { runpod, blobToken, storeId };
}

/** Whether a link points at a file in this app's own Blob store (and nowhere else). */
export function isOwnBlobUrl(value: unknown, storeId: string): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.toLowerCase() === `${storeId.toLowerCase()}.public.blob.vercel-storage.com` && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Whether a link is the file at `pathname` in this store. */
export function isBlobAt(value: unknown, storeId: string, pathname: string): value is string {
  return isOwnBlobUrl(value, storeId) && decodeURIComponent(new URL(value).pathname) === `/${pathname}`;
}

/** A random id for one split's files. */
export function splitId(random: () => string = () => crypto.randomUUID()) {
  return random().replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
}

/** Where one split's files live in the store. */
export function stemPaths(id: string) {
  return {
    input: `stems-in/${id}.wav`,
    outputs: Object.fromEntries(CLOUD_STEMS.map((stem) => [stem, `stems-out/${id}/${stem}.mp3`])) as Record<CloudStem, string>,
  };
}

/** The RunPod job body: the clip's link, the model, and one signed upload target per stem. */
export function stemsJobBody(inputUrl: string, outputs: Record<CloudStem, { pathname: string; token: string }>, model: "htdemucs" | "htdemucs_ft" = "htdemucs") {
  // "task" lets the combined studio worker tell a split from a song; the stems-only worker ignores it.
  return { input: { task: "stems" as const, audio_url: inputUrl, model, bitrate: 192, outputs }, policy: { ...STEMS_POLICY } };
}

export type CloudStemResult = { name: CloudStem; url: string; peak: number };
export type StemsOutput = { ok: true; stems: CloudStemResult[]; seconds: number } | { ok: false; error: string; detail: string };

/**
 * The stems from a COMPLETED job's output: { stems: { vocals: { url, peak }, ... }, seconds }, or
 * { error } when the worker refused or failed. Links outside this app's store are refused.
 */
export function readStemsOutput(output: unknown, storeId: string, expected?: Record<CloudStem, string>): StemsOutput {
  if (!output || typeof output !== "object") return { ok: false, error: "The stem studio returned nothing. Try again.", detail: "empty output" };
  const out = output as { error?: unknown; stems?: unknown; seconds?: unknown };
  if (typeof out.error === "string" && out.error) return { ok: false, error: stemsFailure(out.error), detail: out.error.slice(0, 500) };
  // The song-only worker answers anything without a workflow with its status: the endpoint
  // was shared before it was switched to the combined image.
  if ("comfyui" in out && !("stems" in out)) {
    return { ok: false, error: "The music studio on RunPod doesn't have the stem splitter yet. Switch its endpoint to the SingSong studio image.", detail: "song-only worker" };
  }
  const stems = out.stems && typeof out.stems === "object" ? (out.stems as Record<string, { url?: unknown; peak?: unknown }>) : null;
  if (!stems) return { ok: false, error: "The stem studio returned no stems. Try again.", detail: "no stems" };
  const results: CloudStemResult[] = [];
  for (const name of CLOUD_STEMS) {
    const stem = stems[name];
    const url = stem?.url;
    const fine = expected ? isBlobAt(url, storeId, expected[name]) : isOwnBlobUrl(url, storeId);
    if (!fine) return { ok: false, error: "The stem studio returned an unexpected link. Try again.", detail: `${name}: ${String(url).slice(0, 120)}` };
    const peak = typeof stem.peak === "number" && Number.isFinite(stem.peak) ? stem.peak : 1;
    results.push({ name, url: url as string, peak });
  }
  return { ok: true, stems: results, seconds: typeof out.seconds === "number" ? out.seconds : 0 };
}

/** A plain-words reason for a failed split. */
export function stemsFailure(detail: string): string {
  if (/invalid input/i.test(detail)) return "The stem studio refused the request. Try again.";
  if (/too large|longer than/i.test(detail)) return "This clip is too long for the stem studio. Cut it shorter (up to 10 minutes) and try again.";
  if (/out of memory/i.test(detail)) return "The stem studio ran out of memory on this clip. Try a shorter clip.";
  if (/could not fetch|could not be stored|HTTP 40[13]/i.test(detail)) return "The stem studio couldn't reach the app's storage in time. Try again.";
  return "The stems couldn't be made. Try again.";
}
