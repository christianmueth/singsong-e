/**
 * Remix: a clip from the studio goes to ACE-Step 1.5 with a new style.
 *
 * - "remix": the clip itself is the starting point. The model keeps its melody, chords and
 *   structure and changes the sound; "closeness" sets how much of the original survives.
 * - "sound": the clip is only a reference for the sound (timbre, mix, feel). The model writes new
 *   music in that sound.
 *
 * The clip is uploaded to the app's Blob storage (one-file token), the SingSong studio worker on
 * RunPod (runpod/studio-worker) downloads it into ComfyUI's input folder, and the result comes back
 * like any produced song. Pure functions here; the route does the calls.
 */
import { runpodConfig, type RunpodConfig } from "./runpod-produce";
import { RUNPOD_POLICY, SOURCE_PLACEHOLDER, type ProduceRequest } from "./produce";
import { REMIX_MAX_SECONDS, REMIX_MIN_SECONDS, type Closeness, type RemixKind } from "./remix-shared";

export { REMIX_MAX_SECONDS, REMIX_MIN_SECONDS, type Closeness, type RemixKind };

/** How much of the clip the model redraws: a low value keeps more of the original. */
export const CLOSENESS_DENOISE: Record<Closeness, number> = { close: 0.5, balanced: 0.65, loose: 0.8 };

/** Largest upload (bytes): six minutes of 44.1 kHz stereo 16-bit WAV is about 64 MB. */
export const REMIX_MAX_UPLOAD_BYTES = 70 * 1024 * 1024;
export const REMIX_TOKEN_MS = 20 * 60 * 1000;

/** The name the workflow's LoadAudio node carries; the worker puts the downloaded clip's file name in its place. */
export const REMIX_SOURCE = SOURCE_PLACEHOLDER;

export type RemixConfig = { runpod: RunpodConfig; blobToken: string; storeId: string };

/**
 * Remix needs the song endpoint to run the SingSong studio worker (RUNPOD_STEMS_SHARED=1 says so,
 * as for shared stem splitting) and Blob storage for the upload.
 */
export function remixConfig(env: Record<string, string | undefined> = process.env): RemixConfig | null {
  const shared = /^(1|true|yes)$/i.test(env.RUNPOD_STEMS_SHARED?.trim() ?? "");
  const runpod = shared ? runpodConfig(env) : null;
  const blobToken = env.BLOB_READ_WRITE_TOKEN?.trim();
  const storeId = blobToken?.split("_")[3];
  if (!runpod || !blobToken || !storeId || !/^[A-Za-z0-9]+$/.test(storeId)) return null;
  return { runpod, blobToken, storeId };
}

/** Where a remix's clip is uploaded: named after its reservation, so nothing else needs to be stored. */
export const remixPath = (ticket: string) => `remix-in/${ticket}.wav`;
export const remixUrl = (storeId: string, ticket: string) => `https://${storeId.toLowerCase()}.public.blob.vercel-storage.com/${remixPath(ticket)}`;

export type RemixSettings = {
  kind: RemixKind;
  closeness: Closeness;
  /** What it should sound like, in the person's words. */
  style: string;
  /** The clip's length in seconds. */
  seconds: number;
  vocals: boolean;
  lyrics: string;
  title: string;
  tempo: number;
  beatsPerBar: number;
  key: string;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max) : "");

export function parseRemixSettings(value: unknown): { ok: true; settings: RemixSettings } | { ok: false; error: string } {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const style = text(raw.style, 300);
  if (style.length < 3) return { ok: false, error: "Say what the remix should sound like." };
  const seconds = Number(raw.seconds);
  if (!Number.isFinite(seconds) || seconds < REMIX_MIN_SECONDS) return { ok: false, error: `The clip needs to be at least ${REMIX_MIN_SECONDS} seconds long.` };
  if (seconds > REMIX_MAX_SECONDS + 1) return { ok: false, error: `The clip can be up to ${REMIX_MAX_SECONDS / 60} minutes long. Cut it shorter.` };
  const lyrics = text(raw.lyrics, 4000);
  const vocals = raw.vocals === true && lyrics.length > 0;
  const tempo = Number(raw.tempo);
  return {
    ok: true,
    settings: {
      kind: raw.kind === "sound" ? "sound" : "remix",
      closeness: raw.closeness === "close" || raw.closeness === "loose" ? raw.closeness : "balanced",
      style,
      seconds: Math.round(Math.min(REMIX_MAX_SECONDS, seconds)),
      vocals,
      lyrics: vocals ? lyrics : "",
      title: text(raw.title, 80) || "Remix",
      tempo: Number.isFinite(tempo) ? Math.round(Math.min(300, Math.max(30, tempo))) : 100,
      beatsPerBar: raw.beatsPerBar === 3 ? 3 : raw.beatsPerBar === 6 ? 6 : raw.beatsPerBar === 2 ? 2 : 4,
      key: text(raw.key, 30),
    },
  };
}

/** The remix as a produce request, so the caption, lyrics and workflow are made the usual way. */
export function remixRequest(settings: RemixSettings): ProduceRequest {
  const what =
    settings.kind === "remix"
      ? `A remix of the person's uploaded recording, keeping its melody and structure. Make it sound like: ${settings.style}`
      : `New music with the sound and feel of the person's uploaded recording, in this style: ${settings.style}`;
  return {
    title: settings.title,
    feel: settings.style,
    description: what.slice(0, 300),
    instruments: [],
    tempo: settings.tempo,
    beatsPerBar: settings.beatsPerBar,
    key: settings.key,
    vocals: settings.vocals,
    lyrics: settings.lyrics,
    duration: settings.seconds,
  };
}

/** The RunPod job body for the studio worker: the clip's link and the workflow to run with it. */
export function remixJobBody(workflow: Record<string, unknown>, sourceUrl: string) {
  return { input: { task: "remix" as const, source_url: sourceUrl, workflow }, policy: { ...RUNPOD_POLICY } };
}

/** A plain-words reason for a failed remix, from the worker's error. */
export function remixFailure(detail: string): string | null {
  if (detail.includes(REMIX_SOURCE)) return "The music studio on RunPod can't remix yet. Switch its endpoint to the latest SingSong studio image.";
  if (/ReferenceTimbreAudio/.test(detail)) return "\"Borrow its sound\" isn't available on this music studio yet. Use \"Remix it\" instead.";
  if (/could not fetch the audio|too large/i.test(detail)) return "The music studio couldn't get the clip from storage. Try again.";
  return null;
}
