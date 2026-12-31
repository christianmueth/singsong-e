import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { del, put } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { CLOSENESS_DENOISE, parseRemixSettings, REMIX_MAX_SECONDS, REMIX_MAX_UPLOAD_BYTES, REMIX_TOKEN_MS, remixConfig, remixFailure, remixJobBody, remixPath, remixRequest, remixUrl } from "@/lib/timeline/remix";
import { isBlobAt } from "@/lib/timeline/stems-cloud";
import { ask } from "@/lib/timeline/ask-model";
import {
  aceFields,
  buildAceStepXlWorkflow,
  buildRemixWorkflow,
  captionMessages,
  captionSchema,
  fallbackCaption,
  jobToken,
  parseProduceRequest,
  readCaption,
  readStructure,
  readVocalPlan,
  withPlan,
  readJobToken,
  readRunpodAudio,
  runpodFailure,
  runpodState,
  type ProduceService,
  type ProduceState,
} from "@/lib/timeline/produce";
import { cancelRunpodJob, getRunpodJob, getRunpodWorkers, runpodConfig, RunpodError, submitRunpodBody, submitRunpodJob, type RunpodConfig } from "@/lib/timeline/runpod-produce";
import { PRODUCE_FAMILY, produceLimits, produceStore } from "@/lib/timeline/produce-store";
import { isPremiumUser } from "@/lib/premium";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * "Produce it": finished audio for a song from ACE-Step 1.5 (open source).
 *
 * Where the model runs, in order of preference:
 * - RUNPOD_API_KEY + RUNPOD_ENDPOINT_ID: a RunPod Serverless endpoint running the ComfyUI
 *   ACE-Step 1.5 XL worker (XL Turbo). Billed per second only while a worker runs; it scales to
 *   zero, so the first song after a quiet spell waits for a worker to start (a cold start).
 * - ACESTEP_API_URL: your own server running the official ACE-Step API (`uv run acestep-api`),
 *   with ACESTEP_API_KEY if it has one.
 * - FAL_KEY: fal.ai's hosted copy of ACE-Step 1.5, paid per second of audio.
 * With none set, the feature reports that it isn't set up and the studio hides the button.
 *
 * POST { mode: "start", ...song } → { job }
 * POST { mode: "status", job } → { status: queued | initializing | generating | done | failed, audioUrl?, error? }
 * POST { mode: "cancel", job } → { ok }
 * GET ?job=<service>:<id> streams a finished song (RunPod without Blob storage, or your own server).
 * GET with no job → { available, service }. It never contacts the music service.
 */

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
const FAL_MODEL = "fal-ai/ace-step-1.5";

type Service = { kind: "runpod"; config: RunpodConfig } | { kind: "self"; base: string; key?: string } | { kind: "fal"; base: string; key: string };
function service(): Service | null {
  const runpod = runpodConfig();
  if (runpod) return { kind: "runpod", config: runpod };
  const self = process.env.ACESTEP_API_URL?.trim().replace(/\/+$/, "");
  if (self && /^https?:\/\//.test(self)) return { kind: "self", base: self, key: process.env.ACESTEP_API_KEY?.trim() || undefined };
  const fal = process.env.FAL_KEY?.trim();
  if (fal) return { kind: "fal", base: (process.env.FAL_QUEUE_URL?.trim() || "https://queue.fal.run").replace(/\/+$/, ""), key: fal };
  return null;
}

/** Vercel Blob (the project's file storage) keeps produced songs past RunPod's 30-minute window. */
const hasBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const state = (status: ProduceState, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: true, status, ...extra });

async function call(url: string, init: RequestInit, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

const selfHeaders = (svc: Extract<Service, { kind: "self" }>) => ({ "Content-Type": "application/json", ...(svc.key ? { Authorization: `Bearer ${svc.key}` } : {}) });
const falHeaders = (svc: Extract<Service, { kind: "fal" }>) => ({ "Content-Type": "application/json", Authorization: `Key ${svc.key}` });

/** The official ACE-Step API's answer for one task: 0 running, 1 done (with its file), 2 failed. */
async function selfTask(svc: Extract<Service, { kind: "self" }>, id: string) {
  const response = await call(`${svc.base}/query_result`, { method: "POST", headers: selfHeaders(svc), body: JSON.stringify({ task_id_list: [id] }) });
  if (!response.ok) throw new Error(`query ${response.status}`);
  const data = (await response.json()) as { data?: { status?: number; result?: unknown; queue_position?: number }[] };
  const task = data.data?.[0];
  let file = "";
  if (task?.status === 1) {
    const result = typeof task.result === "string" ? (JSON.parse(task.result) as { file?: string }[]) : (task.result as { file?: string }[] | undefined);
    file = result?.find((item) => typeof item?.file === "string")?.file ?? "";
  }
  return { status: task?.status ?? 0, file, position: task?.queue_position };
}

async function signedIn() {
  if (!hasClerkEnv) return "local";
  const session = await auth();
  return session.userId ?? null;
}

const store = () => produceStore();
const quietly = (work: Promise<unknown>) => work.catch((error) => console.warn("[produce] record update failed", error instanceof Error ? error.message : error));

/** The job's record, if this person may see it. A job recorded for someone else is refused. */
async function ownedRecord(userId: string, kind: ProduceService, id: string) {
  const record = await store()
    .find(kind, id)
    .catch(() => null);
  if (record && record.clerkUserId !== userId) return "forbidden" as const;
  return record;
}

// One upload per finished song per server instance, even if two status checks arrive together.
const uploads = new Map<string, Promise<string>>();

/** A finished RunPod song: decoded, stored in Blob storage when available, and its link returned. */
async function finishRunpod(output: unknown, id: string, recordId: string | undefined): Promise<{ audioUrl: string } | { error: string }> {
  const audio = readRunpodAudio(output);
  if (!audio.ok) {
    console.warn(`[produce] RunPod job ${id} returned no usable audio: ${audio.detail}`);
    if (recordId) await quietly(store().update(recordId, { status: "failed", error: audio.detail.slice(0, 300) }));
    return { error: remixFailure(audio.detail) ?? audio.error };
  }
  if (!hasBlob()) {
    // No file storage: the browser downloads it through this route while RunPod still holds it.
    if (recordId) await quietly(store().update(recordId, { status: "done" }));
    return { audioUrl: `/api/workspace/produce?job=${encodeURIComponent(jobToken("runpod", id))}` };
  }
  let upload = uploads.get(id);
  if (!upload) {
    const extension = audio.contentType === "audio/mpeg" ? "mp3" : (audio.filename.split(".").pop() ?? "audio");
    upload = put(`produced/${id}.${extension}`, Buffer.from(audio.bytes), { access: "public", contentType: audio.contentType, addRandomSuffix: true }).then((blob) => blob.url);
    uploads.set(id, upload);
    // The timer doesn't keep the process alive on its own.
    upload.finally(() => setTimeout(() => uploads.delete(id), 60_000).unref?.()).catch(() => undefined);
  }
  try {
    const audioUrl = await upload;
    if (recordId) await quietly(store().update(recordId, { status: "done", audioUrl }));
    return { audioUrl };
  } catch (error) {
    uploads.delete(id);
    console.warn(`[produce] Blob upload failed for RunPod job ${id}`, error instanceof Error ? error.message : error);
    // Storage failed: fall back to downloading through this route.
    return { audioUrl: `/api/workspace/produce?job=${encodeURIComponent(jobToken("runpod", id))}` };
  }
}

async function runpodStatus(svc: Extract<Service, { kind: "runpod" }>, userId: string, id: string) {
  const record = await ownedRecord(userId, "runpod", id);
  if (record === "forbidden") return fail("Unknown job.", 404);
  // Already finished and stored: no need to ask RunPod again.
  if (record?.audioUrl) return state("done", { audioUrl: record.audioUrl });
  if (record?.status === "cancelled") return state("failed", { error: "The song was cancelled." });
  const job = await getRunpodJob(svc.config, id);
  if (!job) {
    if (record) await quietly(store().update(record.id, { status: "failed", error: "expired" }));
    return state("failed", { error: "This song is no longer available from the music studio (finished songs are kept for 30 minutes). Produce it again." });
  }
  // Worker counts only matter while the job waits, to tell a cold start from a queue.
  const workers = job.status === "IN_QUEUE" ? await getRunpodWorkers(svc.config) : null;
  const status = runpodState(job.status, workers);
  // A remix's uploaded clip isn't needed once the job has ended.
  if ((status === "done" || status === "failed") && record) await dropRemixInput(record.id);
  if (status === "done") {
    const done = await finishRunpod(job.output, id, record?.id);
    return "error" in done ? state("failed", { error: done.error }) : state("done", { audioUrl: done.audioUrl });
  }
  if (status === "failed") {
    const detail = typeof job.error === "string" ? job.error : JSON.stringify((job.output as { error?: unknown } | undefined)?.error ?? job.status ?? "");
    const error = remixFailure(String(detail)) ?? runpodFailure(job);
    console.warn(`[produce] RunPod job ${id} ended ${job.status}: ${String(detail).slice(0, 500)}`);
    if (record) await quietly(store().update(record.id, { status: job.status === "CANCELLED" ? "cancelled" : "failed", error: String(detail).slice(0, 300) }));
    return state("failed", { error });
  }
  const recorded = status === "generating" ? "running" : "queued";
  if (record && record.status !== recorded) await quietly(store().update(record.id, { status: recorded }));
  return state(status, { waitedSeconds: typeof job.delayTime === "number" ? Math.round(job.delayTime / 1000) : null });
}

/**
 * Reserves one produced song (a remix counts as one) under the person's plan's limits, or answers
 * with the reason it can't.
 */
async function reserveSong(userId: string, provider: ProduceService): Promise<{ ok: true; id: string } | { ok: false; response: NextResponse }> {
  const premium = await isPremiumUser(userId).catch(() => false);
  const limits = produceLimits(process.env, premium);
  const reservation = await store().reserve(userId, provider, limits, PRODUCE_FAMILY);
  if (reservation.ok) return reservation;
  const no = (error: string) => ({ ok: false as const, response: fail(error, 429) });
  if (reservation.reason === "user") {
    if (premium) return no(`That's ${limits.perUser} produced songs today, the most for one day. Try again tomorrow.`);
    const more = produceLimits(process.env, true).perUser;
    return no(`That's ${limits.perUser} produced songs today, the most for one day on the free plan. Try again tomorrow, or get Premium for up to ${more} a day.`);
  }
  if (reservation.reason === "month") return no(`That's ${limits.perMonth} produced songs in the last 30 days, the most Premium includes. More open up as the oldest ones pass 30 days.`);
  if (reservation.reason === "everyone") return no("Lots of songs are being produced today. Try again tomorrow.");
  if (reservation.reason === "active") return no("You already have a song being produced. Wait for it to finish (or close the studio for half an hour), then try again.");
  return no("The music studio is busy with other songs right now. Try again in a few minutes.");
}

/** Deletes a remix's uploaded clip (a song that wasn't a remix has none: the delete does nothing). */
const dropRemixInput = (ticket: string) => {
  const config = remixConfig();
  return config ? del(remixUrl(config.storeId, ticket), { token: config.blobToken }).catch(() => undefined) : Promise.resolve();
};

/**
 * Remix (see lib/timeline/remix.ts):
 * POST { mode: "remix-upload", bytes } → { ticket, pathname, token }: the browser uploads the clip as WAV
 * POST { mode: "remix-start", ticket, url, remix: settings } → { job } (then "status" as for any song)
 * POST { mode: "remix-cancel", ticket } → cancels and deletes the upload
 */
async function remixRoute(userId: string, body: Record<string, unknown>) {
  const config = remixConfig();
  if (!config) return fail("Remixing isn't set up on this server yet.", 503);
  if (body.mode === "remix-upload") {
    const bytes = body.bytes;
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 44) return fail("Send the clip's size.", 400);
    if (bytes > REMIX_MAX_UPLOAD_BYTES) return fail(`The clip can be up to ${REMIX_MAX_SECONDS / 60} minutes long. Cut it shorter.`, 413);
    const reserved = await reserveSong(userId, "runpod");
    if (!reserved.ok) return reserved.response;
    try {
      const token = await generateClientTokenFromReadWriteToken({
        token: config.blobToken,
        pathname: remixPath(reserved.id),
        allowedContentTypes: ["audio/wav"],
        maximumSizeInBytes: REMIX_MAX_UPLOAD_BYTES,
        validUntil: Date.now() + REMIX_TOKEN_MS,
        addRandomSuffix: false,
      });
      return NextResponse.json({ ok: true, ticket: reserved.id, pathname: remixPath(reserved.id), token });
    } catch (error) {
      await quietly(store().release(reserved.id));
      console.warn("[produce] remix token failed", error instanceof Error ? error.message : error);
      return fail("The upload couldn't be prepared. Try again.", 500);
    }
  }
  const ticket = typeof body.ticket === "string" && /^[\w-]{4,64}$/.test(body.ticket) ? body.ticket : "";
  const record = ticket ? await store().get(ticket).catch(() => null) : null;
  if (!record || record.clerkUserId !== userId || record.provider !== "runpod") return fail("Unknown remix.", 404);
  if (body.mode === "remix-cancel") {
    if (record.providerJobId) await cancelRunpodJob(config.runpod, record.providerJobId).catch(() => false);
    // Nothing was started yet: it doesn't count.
    if (record.status === "starting") await quietly(store().release(record.id));
    else await quietly(store().update(record.id, { status: "cancelled" }));
    await dropRemixInput(record.id);
    return NextResponse.json({ ok: true });
  }
  if (record.status !== "starting" || record.providerJobId) return fail("Unknown remix.", 404);
  const giveUp = async (error: string, status: number) => {
    await quietly(store().release(record.id));
    await dropRemixInput(record.id);
    return fail(error, status);
  };
  if (!isBlobAt(body.url, config.storeId, remixPath(record.id))) return giveUp("The uploaded clip wasn't found. Try again.", 400);
  const parsed = parseRemixSettings(body.remix);
  if (!parsed.ok) return giveUp(parsed.error, 400);
  const settings = parsed.settings;
  const base = remixRequest(settings);
  const answer = await ask(captionMessages(base), captionSchema(base), 0.7, "plan", 20_000).catch(() => null);
  const caption = (answer?.ok ? readCaption(answer.content) : "") || fallbackCaption(base);
  // The section directions are kept; a remix keeps the clip's length, so no instrumental break is added.
  const plan = base.vocals && answer?.ok ? readVocalPlan(answer.content, base.lyrics) : null;
  const request = { ...base, plan: plan ? { ...plan, solo: null } : null, structure: !base.vocals && settings.kind === "sound" && answer?.ok ? readStructure(answer.content) : null };
  try {
    const seed = Math.floor(Math.random() * 2 ** 32);
    const workflow = buildRemixWorkflow(request, caption, seed, { kind: settings.kind, denoise: CLOSENESS_DENOISE[settings.closeness] });
    const id = await submitRunpodBody(config.runpod, remixJobBody(workflow, body.url as string));
    await quietly(store().attach(record.id, id));
    return NextResponse.json({ ok: true, job: jobToken("runpod", id), service: "runpod", caption });
  } catch (error) {
    console.warn("[produce] remix submit failed", error instanceof Error ? error.message : error);
    const refused = error instanceof RunpodError && typeof error.httpStatus === "number";
    if (!refused) {
      // A timeout might have started the job anyway: it still counts.
      await quietly(store().update(record.id, { status: "failed", error: "submit timed out" }));
      await dropRemixInput(record.id);
      return fail("The music model couldn't be reached. Try again in a moment.", 502);
    }
    return giveUp(error.httpStatus === 401 ? "The music studio refused this server's key. Check the music service settings." : "The music model couldn't be reached. Try again in a moment.", 502);
  }
}

export async function GET(req: Request) {
  const userId = await signedIn();
  if (!userId) return fail("Sign in to produce songs.", 401);
  const url = new URL(req.url);
  const svc = service();
  const job = readJobToken(url.searchParams.get("job"));
  if (!job) return NextResponse.json({ ok: true, available: Boolean(svc), service: svc?.kind ?? null, remix: svc?.kind === "runpod" && Boolean(remixConfig()) });
  if (!svc || svc.kind !== job.kind) return fail("Not found.", 404);

  if (svc.kind === "runpod") {
    const record = await ownedRecord(userId, "runpod", job.id);
    if (record === "forbidden") return fail("Not found.", 404);
    const status = await getRunpodJob(svc.config, job.id).catch(() => null);
    if (!status || status.status !== "COMPLETED") return fail("That song isn't ready.", 404);
    const audio = readRunpodAudio(status.output);
    if (!audio.ok) return fail(audio.error, 502);
    return new Response(Buffer.from(audio.bytes), { headers: { "Content-Type": audio.contentType, "Content-Length": String(audio.bytes.length), "Cache-Control": "private, no-store" } });
  }
  if (svc.kind !== "self") return fail("Not found.", 404);
  // The file path comes from the ACE-Step server itself, never from the browser.
  const task = await selfTask(svc, job.id).catch(() => null);
  if (!task || task.status !== 1 || !task.file.startsWith("/v1/audio?path=")) return fail("That song isn't ready.", 404);
  const audio = await call(`${svc.base}${task.file}`, { headers: svc.key ? { Authorization: `Bearer ${svc.key}` } : {} }, 50_000).catch(() => null);
  if (!audio?.ok || !audio.body) return fail("The produced song couldn't be fetched.", 502);
  return new Response(audio.body, { headers: { "Content-Type": audio.headers.get("content-type") ?? "audio/mpeg", "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const userId = await signedIn();
  if (!userId) return fail("Sign in to produce songs.", 401);
  const svc = service();
  if (!svc) return fail("Producing finished audio isn't set up on this server yet.", 503);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  if (body?.mode === "cancel") {
    const job = readJobToken(body.job);
    if (!job || job.kind !== svc.kind) return fail("Unknown job.", 400);
    const record = await ownedRecord(userId, job.kind, job.id);
    if (record === "forbidden") return fail("Unknown job.", 404);
    if (svc.kind === "runpod") await cancelRunpodJob(svc.config, job.id);
    if (record) await quietly(store().update(record.id, { status: "cancelled" }));
    if (record) await dropRemixInput(record.id);
    return NextResponse.json({ ok: true });
  }

  if (body?.mode === "status") {
    const job = readJobToken(body.job);
    if (!job || job.kind !== svc.kind) return fail("Unknown job.", 400);
    try {
      if (svc.kind === "runpod") return await runpodStatus(svc, userId, job.id);
      const record = await ownedRecord(userId, job.kind, job.id);
      if (record === "forbidden") return fail("Unknown job.", 404);
      const settle = (status: "done" | "failed") => (record ? quietly(store().update(record.id, { status })) : Promise.resolve());
      if (svc.kind === "self") {
        const task = await selfTask(svc, job.id);
        if (task.status === 2) return (await settle("failed"), state("failed"));
        if (task.status === 1) return (await settle("done"), state("done", { audioUrl: `/api/workspace/produce?job=${encodeURIComponent(jobToken("self", job.id))}` }));
        return state(task.position ? "queued" : "generating", { position: task.position ?? null });
      }
      const status = await call(`${svc.base}/${FAL_MODEL}/requests/${job.id}/status`, { headers: falHeaders(svc) });
      if (!status.ok) return status.status === 404 ? (await settle("failed"), state("failed")) : state("generating");
      const progress = (await status.json()) as { status?: string; queue_position?: number };
      if (progress.status !== "COMPLETED") return state(progress.status === "IN_QUEUE" ? "queued" : "generating", { position: progress.queue_position ?? null });
      const result = await call(`${svc.base}/${FAL_MODEL}/requests/${job.id}`, { headers: falHeaders(svc) });
      if (!result.ok) return (await settle("failed"), state("failed"));
      const output = (await result.json()) as { audio?: { url?: string } };
      const audioUrl = output.audio?.url;
      // Only https links (a local http one only when testing against a local stand-in for fal).
      const local = svc.base.startsWith("http://127.0.0.1") && audioUrl?.startsWith("http://127.0.0.1");
      if (!audioUrl || !(/^https:\/\//.test(audioUrl) || local)) return (await settle("failed"), state("failed"));
      return (await settle("done"), state("done", { audioUrl }));
    } catch (error) {
      // A slow or failed answer is not a failed song: the browser asks again.
      if (error instanceof RunpodError && error.httpStatus === 401) return fail("The music studio refused this server's key. Check RUNPOD_API_KEY.", 502);
      return state("generating", { retrying: true });
    }
  }

  if (body?.mode === "remix-upload" || body?.mode === "remix-start" || body?.mode === "remix-cancel") {
    if (svc.kind !== "runpod") return fail("Remixing isn't set up on this server yet.", 503);
    return remixRoute(userId, body);
  }

  const parsed = parseProduceRequest(body);
  if (!parsed.ok) return fail(parsed.error, 400);
  const reserved = await reserveSong(userId, svc.kind);
  if (!reserved.ok) return reserved.response;
  const reservation = reserved;
  // The style caption: written by the language model when it is available (never naming artists);
  // for an instrumental it also suggests the song's sections in the genre's own terms.
  const answer = await ask(captionMessages(parsed.request), captionSchema(parsed.request), 0.7, "plan", 20_000).catch(() => null);
  const caption = (answer?.ok ? readCaption(answer.content) : "") || fallbackCaption(parsed.request);
  // A sung song also gets a direction per section and, where the genre has one, an instrumental break.
  const planned = withPlan(parsed.request, parsed.request.vocals && answer?.ok ? readVocalPlan(answer.content, parsed.request.lyrics) : null);
  const request = { ...planned, structure: !parsed.request.vocals && answer?.ok ? readStructure(answer.content) : null };
  try {
    let id: string;
    if (svc.kind === "runpod") {
      const seed = Math.floor(Math.random() * 2 ** 32);
      id = await submitRunpodJob(svc.config, buildAceStepXlWorkflow(request, caption, seed));
    } else if (svc.kind === "self") {
      const fields = aceFields(request, caption);
      const response = await call(`${svc.base}/release_task`, {
        method: "POST",
        headers: selfHeaders(svc),
        body: JSON.stringify({ ...fields, audio_duration: fields.duration, vocal_language: "en", thinking: true, audio_format: "mp3", batch_size: 1 }),
      });
      const data = (await response.json().catch(() => null)) as { data?: { task_id?: string } } | null;
      const task = data?.data?.task_id;
      if (!response.ok || !task || !/^[\w-]{6,100}$/.test(task)) throw new RunpodError("no task", response.status);
      id = task;
    } else {
      const response = await call(`${svc.base}/${FAL_MODEL}`, {
        method: "POST",
        headers: falHeaders(svc),
        body: JSON.stringify({ ...aceFields(request, caption), vocal_language: "en", thinking: true, num_outputs: 1 }),
      });
      const data = (await response.json().catch(() => null)) as { request_id?: string } | null;
      const requestId = data?.request_id;
      if (!response.ok || !requestId || !/^[\w-]{6,100}$/.test(requestId)) throw new RunpodError("no request", response.status);
      id = requestId;
    }
    await quietly(store().attach(reservation.id, id));
    return NextResponse.json({ ok: true, job: jobToken(svc.kind, id), service: svc.kind, caption });
  } catch (error) {
    const refused = error instanceof RunpodError && typeof error.httpStatus === "number";
    console.warn(`[produce] ${svc.kind} submit failed`, error instanceof Error ? error.message : error);
    // Refused outright: nothing was started, so it doesn't count. A timeout might have started a
    // job anyway, so it still counts toward the day (but not as in progress).
    if (refused) await quietly(store().release(reservation.id));
    else await quietly(store().update(reservation.id, { status: "failed", error: "submit timed out" }));
    if (refused && error.httpStatus === 401) return fail("The music studio refused this server's key. Check the music service settings.", 502);
    return fail("The music model couldn't be reached. Try again in a moment.", 502);
  }
}
