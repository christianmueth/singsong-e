/**
 * The HTTP side of "Produce it" on RunPod Serverless (server only: the API key never leaves it).
 *
 * Only three calls are ever made, and only for a song someone asked for:
 * - POST /run once per song (never retried: a retried /run can start a second, billed job),
 * - GET /status/{id} while the studio waits, plus GET /health while the job is still queued
 *   (worker counts only; it submits nothing, so it never wakes a GPU),
 * - POST /cancel/{id} when the studio gives up on a song.
 * Nothing here pings the endpoint on its own.
 */

import { buildAceStepXlWorkflow, runpodRunBody } from "./produce";

export type RunpodConfig = { base: string; key: string };
type Fetch = typeof fetch;

/**
 * RUNPOD_API_KEY and an endpoint id (RUNPOD_ENDPOINT_ID for "Produce it", RUNPOD_STEMS_ENDPOINT_ID
 * for stem splitting), both required; RUNPOD_API_BASE only for local tests.
 */
export function runpodConfig(env: Record<string, string | undefined> = process.env, endpointVar = "RUNPOD_ENDPOINT_ID"): RunpodConfig | null {
  const key = env.RUNPOD_API_KEY?.trim().replace(/^bearer\s+/i, "");
  const endpoint = env[endpointVar]?.trim();
  if (!key || !endpoint || !/^[A-Za-z0-9_-]{4,64}$/.test(endpoint)) return null;
  const api = (env.RUNPOD_API_BASE?.trim() || "https://api.runpod.ai/v2").replace(/\/+$/, "");
  if (!/^https:\/\//.test(api) && !/^http:\/\/127\.0\.0\.1(:\d+)?(\/|$)/.test(api)) return null;
  return { base: `${api}/${endpoint}`, key };
}

const headers = (config: RunpodConfig) => ({ "Content-Type": "application/json", Authorization: `Bearer ${config.key}` });

async function call(fetcher: Fetch, url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

export class RunpodError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
  }
}

/** Submits one song; returns RunPod's job id. Throws RunpodError on any refusal. */
export async function submitRunpodJob(config: RunpodConfig, workflow: ReturnType<typeof buildAceStepXlWorkflow>, fetcher: Fetch = fetch): Promise<string> {
  return submitRunpodBody(config, runpodRunBody(workflow), fetcher);
}

/** Submits any job body ({ input, policy }); returns RunPod's job id. Never retried. */
export async function submitRunpodBody(config: RunpodConfig, body: { input: unknown; policy?: unknown }, fetcher: Fetch = fetch): Promise<string> {
  const response = await call(fetcher, `${config.base}/run`, { method: "POST", headers: headers(config), body: JSON.stringify(body) }, 20_000);
  const data = (await response.json().catch(() => null)) as { id?: unknown; status?: unknown; error?: unknown } | null;
  if (!response.ok) throw new RunpodError(`run ${response.status}${typeof data?.error === "string" ? `: ${data.error.slice(0, 200)}` : ""}`, response.status);
  const id = typeof data?.id === "string" ? data.id : "";
  if (!/^[\w-]{6,100}$/.test(id)) throw new RunpodError("run: no job id");
  return id;
}

export type RunpodJob = { id?: string; status?: string; delayTime?: number; executionTime?: number; output?: unknown; error?: unknown };

/** A job's status. null when RunPod no longer knows the job (404: expired or never existed). */
export async function getRunpodJob(config: RunpodConfig, id: string, fetcher: Fetch = fetch): Promise<RunpodJob | null> {
  // A finished job carries the song itself (several MB of base64), so allow time to read it.
  const response = await call(fetcher, `${config.base}/status/${encodeURIComponent(id)}`, { headers: headers(config) }, 45_000);
  // (Stem jobs return links, not audio, so their answers are small.)
  if (response.status === 404) return null;
  if (!response.ok) throw new RunpodError(`status ${response.status}`, response.status);
  return (await response.json()) as RunpodJob;
}

/** Worker counts (idle, initializing, running...). A read only: it starts no worker. */
export async function getRunpodWorkers(config: RunpodConfig, fetcher: Fetch = fetch) {
  try {
    const response = await call(fetcher, `${config.base}/health`, { headers: headers(config) }, 8_000);
    if (!response.ok) return null;
    const data = (await response.json()) as { workers?: Record<string, unknown> };
    const workers = data.workers ?? {};
    const count = (name: string) => (typeof workers[name] === "number" ? (workers[name] as number) : 0);
    return { idle: count("idle"), ready: count("ready"), running: count("running"), initializing: count("initializing"), throttled: count("throttled"), unhealthy: count("unhealthy") };
  } catch {
    return null;
  }
}

/** Cancels a job (queued jobs never start; a running one stops). Best effort. */
export async function cancelRunpodJob(config: RunpodConfig, id: string, fetcher: Fetch = fetch): Promise<boolean> {
  try {
    const response = await call(fetcher, `${config.base}/cancel/${encodeURIComponent(id)}`, { method: "POST", headers: headers(config) }, 10_000);
    return response.ok;
  } catch {
    return false;
  }
}
