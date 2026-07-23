/* eslint-disable @typescript-eslint/no-explicit-any */

export type MusicGenerationInput = {
  prompt: string;
  songType: string;
  creativeDirection: string;
  mood: string;
  bpm: number;
  keySignature: string;
  durationSeconds: number;
  seed: number;
};

export type MusicGenerationFailureReason =
  | "NOT_CONFIGURED"
  | "HTTP_ERROR"
  | "BAD_OUTPUT"
  | "TIMEOUT"
  | "JOB_FAILED"
  | "EXCEPTION";

export type MusicGenerationResult =
  | {
      ok: true;
      provider: "generic" | "runpod";
      audioUrl?: string;
      audioBase64?: string;
      mimeType?: string;
      seed: number;
      raw?: unknown;
    }
  | {
      ok: false;
      reason: MusicGenerationFailureReason;
      message: string;
      provider?: "generic" | "runpod";
      status?: number;
      raw?: unknown;
    };

type RunMode = "runsync" | "run";

function parseRunModeFromEndpoint(endpoint: string): RunMode | null {
  const normalized = endpoint.replace(/\/+$/, "");
  if (normalized.endsWith("/runsync")) return "runsync";
  if (normalized.endsWith("/run")) return "run";
  return null;
}

function isRunpodEndpoint(endpoint: string) {
  return /api\.runpod\.ai\/v2\//i.test(endpoint);
}

function buildRunpodUrls() {
  const explicit = String(process.env.MUSIC_GENERATION_ENDPOINT || "").trim();
  const endpointId = String(process.env.MUSIC_GENERATION_ENDPOINT_ID || "").trim();
  const useRunMode = process.env.MUSIC_GENERATION_USE_RUN === "1";

  if (!explicit && !endpointId) return null;

  if (explicit) {
    const normalized = explicit.replace(/\/+$/, "");
    const mode = parseRunModeFromEndpoint(normalized) ?? (useRunMode ? "run" : "runsync");
    if (mode === "run") {
      const runUrl = normalized.endsWith("/run") ? normalized : `${normalized}/run`;
      return { mode, runUrl, statusBaseUrl: runUrl.replace(/\/+run$/, "") };
    }

    const runUrl = normalized.endsWith("/runsync") ? normalized : `${normalized}/runsync`;
    return { mode, runUrl, statusBaseUrl: runUrl.replace(/\/+runsync$/, "") };
  }

  const mode: RunMode = useRunMode ? "run" : "runsync";
  const base = `https://api.runpod.ai/v2/${endpointId}`;
  return { mode, runUrl: `${base}/${mode}`, statusBaseUrl: base };
}

function buildStatusUrl(statusBaseUrl: string, jobId: string) {
  return `${statusBaseUrl.replace(/\/+$/, "")}/status/${encodeURIComponent(jobId)}`;
}

function getApiKey() {
  return String(process.env.MUSIC_GENERATION_API_KEY || process.env.RUNPOD_API_KEY || "").trim();
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function parseJsonOrText(response: Response): Promise<any> {
  try {
    return await response.json();
  } catch {
    return await response.text().catch(() => null);
  }
}

function cleanMimeType(value: unknown) {
  const text = String(value || "").trim();
  return text || undefined;
}

function cleanSeed(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : undefined;
}

function extractAudioPayload(raw: any) {
  const candidates = [raw?.output, raw?.data, raw?.result, raw].filter(Boolean);

  for (const candidate of candidates) {
    const audioUrl =
      candidate?.audioUrl ||
      candidate?.audio_url ||
      candidate?.url ||
      candidate?.fileUrl ||
      candidate?.file_url ||
      candidate?.audio?.url ||
      candidate?.files?.[0]?.url;

    const audioBase64 =
      candidate?.audioBase64 ||
      candidate?.audio_base64 ||
      candidate?.b64_json ||
      candidate?.audio?.base64 ||
      candidate?.audio?.b64_json ||
      candidate?.data?.[0]?.b64_json;

    if (typeof audioUrl === "string" && audioUrl.trim()) {
      return {
        audioUrl: audioUrl.trim(),
        mimeType: cleanMimeType(candidate?.mimeType || candidate?.mime_type || candidate?.audio?.mimeType || candidate?.audio?.mime_type),
        seed: cleanSeed(candidate?.seed),
      };
    }

    if (typeof audioBase64 === "string" && audioBase64.trim()) {
      return {
        audioBase64: audioBase64.trim(),
        mimeType: cleanMimeType(candidate?.mimeType || candidate?.mime_type || candidate?.audio?.mimeType || candidate?.audio?.mime_type),
        seed: cleanSeed(candidate?.seed),
      };
    }
  }

  return null;
}

function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[Truncated]";
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => redactSecrets(entry, depth + 1));

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (/key|token|secret|authorization/i.test(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = redactSecrets(entry, depth + 1);
    }
  }
  return output;
}

export async function generateMusicAudio(input: MusicGenerationInput): Promise<MusicGenerationResult> {
  const explicitEndpoint = String(process.env.MUSIC_GENERATION_ENDPOINT || "").trim();
  const endpointId = String(process.env.MUSIC_GENERATION_ENDPOINT_ID || "").trim();
  const apiKey = getApiKey();
  const timeoutMs = Math.max(30_000, Math.min(300_000, Number(process.env.MUSIC_GENERATION_TIMEOUT_MS || 180_000)));

  if (!explicitEndpoint && !endpointId) {
    return {
      ok: false,
      reason: "NOT_CONFIGURED",
      message: "No real music generation provider is configured.",
    };
  }

  const payload = {
    prompt: input.prompt,
    songType: input.songType,
    creativeDirection: input.creativeDirection,
    mood: input.mood,
    bpm: input.bpm,
    keySignature: input.keySignature,
    durationSeconds: input.durationSeconds,
    seed: input.seed,
  };

  if (endpointId || (explicitEndpoint && isRunpodEndpoint(explicitEndpoint))) {
    const urls = buildRunpodUrls();
    if (!urls || !apiKey) {
      return {
        ok: false,
        reason: "NOT_CONFIGURED",
        message: "RunPod music generation is not fully configured.",
      };
    }

    const authHeader = apiKey.toLowerCase().startsWith("bearer ") ? apiKey : `Bearer ${apiKey}`;

    try {
      if (urls.mode === "runsync") {
        const response = await fetchWithTimeout(
          urls.runUrl,
          {
            method: "POST",
            headers: {
              Authorization: authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ input: payload }),
          },
          timeoutMs
        );

        const raw = await parseJsonOrText(response);
        if (!response.ok) {
          return { ok: false, reason: "HTTP_ERROR", message: `Music provider returned HTTP ${response.status}.`, provider: "runpod", status: response.status, raw: redactSecrets(raw) };
        }

        const extracted = extractAudioPayload(raw);
        if (!extracted) {
          return { ok: false, reason: "BAD_OUTPUT", message: "Music provider returned no audio payload.", provider: "runpod", raw: redactSecrets(raw) };
        }

        return { ok: true, provider: "runpod", ...extracted, seed: extracted.seed ?? input.seed, raw };
      }

      const submitResponse = await fetchWithTimeout(
        urls.runUrl,
        {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ input: payload }),
        },
        Math.min(timeoutMs, 30_000)
      );

      const submitRaw = await parseJsonOrText(submitResponse);
      if (!submitResponse.ok) {
        return { ok: false, reason: "HTTP_ERROR", message: `Music provider submit failed with HTTP ${submitResponse.status}.`, provider: "runpod", status: submitResponse.status, raw: redactSecrets(submitRaw) };
      }

      const jobId = String(submitRaw?.id || submitRaw?.jobId || "").trim();
      if (!jobId) {
        return { ok: false, reason: "BAD_OUTPUT", message: "Music provider did not return a job id.", provider: "runpod", raw: redactSecrets(submitRaw) };
      }

      const startedAt = Date.now();
      const pollMs = Math.max(500, Number(process.env.MUSIC_GENERATION_POLL_MS || 1500));

      while (Date.now() - startedAt < timeoutMs) {
        const response = await fetchWithTimeout(
          buildStatusUrl(urls.statusBaseUrl, jobId),
          {
            method: "POST",
            headers: {
              Authorization: authHeader,
              "Content-Type": "application/json",
            },
          },
          Math.min(timeoutMs, 30_000)
        );

        const raw = await parseJsonOrText(response);
        if (!response.ok) {
          return { ok: false, reason: "HTTP_ERROR", message: `Music provider polling failed with HTTP ${response.status}.`, provider: "runpod", status: response.status, raw: redactSecrets(raw) };
        }

        const status = String(raw?.status || raw?.state || "").toUpperCase();
        if (status === "COMPLETED") {
          const extracted = extractAudioPayload(raw);
          if (!extracted) {
            return { ok: false, reason: "BAD_OUTPUT", message: "Music provider completed without an audio payload.", provider: "runpod", raw: redactSecrets(raw) };
          }

          return { ok: true, provider: "runpod", ...extracted, seed: extracted.seed ?? input.seed, raw };
        }

        if (status === "FAILED" || status === "CANCELLED") {
          return { ok: false, reason: "JOB_FAILED", message: `Music provider job ${status.toLowerCase()}.`, provider: "runpod", raw: redactSecrets(raw) };
        }

        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }

      return { ok: false, reason: "TIMEOUT", message: "Music provider timed out before audio was ready.", provider: "runpod" };
    } catch (error: any) {
      if (String(error?.name || "") === "AbortError") {
        return { ok: false, reason: "TIMEOUT", message: "Music provider request timed out.", provider: "runpod" };
      }

      return { ok: false, reason: "EXCEPTION", message: String(error?.message || error), provider: "runpod" };
    }
  }

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) {
      headers.Authorization = apiKey.toLowerCase().startsWith("bearer ") ? apiKey : `Bearer ${apiKey}`;
    }

    const response = await fetchWithTimeout(
      explicitEndpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

    const raw = await parseJsonOrText(response);
    if (!response.ok) {
      return { ok: false, reason: "HTTP_ERROR", message: `Music provider returned HTTP ${response.status}.`, provider: "generic", status: response.status, raw: redactSecrets(raw) };
    }

    const extracted = extractAudioPayload(raw);
    if (!extracted) {
      return { ok: false, reason: "BAD_OUTPUT", message: "Music provider returned no usable audio payload.", provider: "generic", raw: redactSecrets(raw) };
    }

    return { ok: true, provider: "generic", ...extracted, seed: extracted.seed ?? input.seed, raw };
  } catch (error: any) {
    if (String(error?.name || "") === "AbortError") {
      return { ok: false, reason: "TIMEOUT", message: "Music provider request timed out.", provider: "generic" };
    }

    return { ok: false, reason: "EXCEPTION", message: String(error?.message || error), provider: "generic" };
  }
}