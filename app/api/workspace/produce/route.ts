import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ask } from "@/lib/timeline/ask-model";
import { aceFields, CAPTION_SCHEMA, captionMessages, fallbackCaption, jobToken, parseProduceRequest, readCaption, readJobToken } from "@/lib/timeline/produce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * "Produce it": finished audio for a song from ACE-Step 1.5 (open source, MIT licensed).
 *
 * Where the model runs, in order of preference:
 * - ACESTEP_API_URL: your own server running the official ACE-Step API (`uv run acestep-api`),
 *   with ACESTEP_API_KEY if it has one. No per-song fee beyond the server itself.
 * - FAL_KEY: fal.ai's hosted copy of the same model, paid per second of audio.
 * With neither set, the feature reports that it isn't set up and the studio hides the button.
 *
 * POST { mode: "start", ...song } → { job }      POST { mode: "status", job } → { status, audioUrl? }
 * GET ?job=self:<id> streams a finished song from your own server (it is never exposed directly).
 * GET with no job → { available }.
 */

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
const FAL_MODEL = "fal-ai/ace-step-1.5";

type Service = { kind: "self"; base: string; key?: string } | { kind: "fal"; base: string; key: string };
function service(): Service | null {
  const self = process.env.ACESTEP_API_URL?.trim().replace(/\/+$/, "");
  if (self && /^https?:\/\//.test(self)) return { kind: "self", base: self, key: process.env.ACESTEP_API_KEY?.trim() || undefined };
  const fal = process.env.FAL_KEY?.trim();
  if (fal) return { kind: "fal", base: (process.env.FAL_QUEUE_URL?.trim() || "https://queue.fal.run").replace(/\/+$/, ""), key: fal };
  return null;
}

// Each song costs real GPU time, so there is a daily limit per person and per server instance.
const DAY_MS = 24 * 60 * 60 * 1000;
const perUser = () => Math.max(0, Number(process.env.PRODUCE_PER_DAY ?? 5) || 0);
const dailyCap = () => Math.max(0, Number(process.env.PRODUCE_DAILY_CAP ?? 100) || 0);
const started = new Map<string, number[]>();
let everyone: number[] = [];
function take(userId: string): "ok" | "user" | "everyone" {
  const now = Date.now();
  everyone = everyone.filter((time) => now - time < DAY_MS);
  const mine = (started.get(userId) ?? []).filter((time) => now - time < DAY_MS);
  if (mine.length >= perUser()) return "user";
  if (everyone.length >= dailyCap()) return "everyone";
  mine.push(now);
  everyone.push(now);
  started.set(userId, mine);
  return "ok";
}
function refund(userId: string) {
  started.get(userId)?.pop();
  everyone.pop();
}

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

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

export async function GET(req: Request) {
  const userId = await signedIn();
  if (!userId) return fail("Sign in to produce songs.", 401);
  const url = new URL(req.url);
  const svc = service();
  const job = readJobToken(url.searchParams.get("job"));
  if (!job) return NextResponse.json({ ok: true, available: Boolean(svc), service: svc?.kind ?? null });
  if (!svc || svc.kind !== "self" || job.kind !== "self") return fail("Not found.", 404);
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

  if (body?.mode === "status") {
    const job = readJobToken(body.job);
    if (!job || job.kind !== svc.kind) return fail("Unknown job.", 400);
    try {
      if (svc.kind === "self") {
        const task = await selfTask(svc, job.id);
        if (task.status === 2) return NextResponse.json({ ok: true, status: "failed" });
        if (task.status === 1) return NextResponse.json({ ok: true, status: "done", audioUrl: `/api/workspace/produce?job=${encodeURIComponent(jobToken("self", job.id))}` });
        return NextResponse.json({ ok: true, status: task.position ? "queued" : "running", position: task.position ?? null });
      }
      const status = await call(`${svc.base}/${FAL_MODEL}/requests/${job.id}/status`, { headers: falHeaders(svc) });
      if (!status.ok) return NextResponse.json({ ok: true, status: status.status === 404 ? "failed" : "running" });
      const state = (await status.json()) as { status?: string; queue_position?: number };
      if (state.status !== "COMPLETED") return NextResponse.json({ ok: true, status: state.status === "IN_QUEUE" ? "queued" : "running", position: state.queue_position ?? null });
      const result = await call(`${svc.base}/${FAL_MODEL}/requests/${job.id}`, { headers: falHeaders(svc) });
      if (!result.ok) return NextResponse.json({ ok: true, status: "failed" });
      const output = (await result.json()) as { audio?: { url?: string } };
      const audioUrl = output.audio?.url;
      // Only https links (a local http one only when testing against a local stand-in for fal).
      const local = svc.base.startsWith("http://127.0.0.1") && audioUrl?.startsWith("http://127.0.0.1");
      if (!audioUrl || !(/^https:\/\//.test(audioUrl) || local)) return NextResponse.json({ ok: true, status: "failed" });
      return NextResponse.json({ ok: true, status: "done", audioUrl });
    } catch {
      // A slow answer is not a failure: the browser asks again.
      return NextResponse.json({ ok: true, status: "running" });
    }
  }

  const parsed = parseProduceRequest(body);
  if (!parsed.ok) return fail(parsed.error, 400);
  const allowed = take(userId);
  if (allowed === "user") return fail(`That's ${perUser()} produced songs today, the most for one day. Try again tomorrow.`, 429);
  if (allowed === "everyone") return fail("Lots of songs are being produced today. Try again tomorrow.", 429);
  const request = parsed.request;
  // The style caption: written by the language model when it is available (never naming artists).
  const answer = await ask(captionMessages(request), CAPTION_SCHEMA, 0.6, "plan", 20_000).catch(() => null);
  const caption = (answer?.ok ? readCaption(answer.content) : "") || fallbackCaption(request);
  const fields = aceFields(request, caption);
  try {
    if (svc.kind === "self") {
      const response = await call(`${svc.base}/release_task`, {
        method: "POST",
        headers: selfHeaders(svc),
        body: JSON.stringify({ ...fields, audio_duration: fields.duration, vocal_language: "en", thinking: true, audio_format: "mp3", batch_size: 1 }),
      });
      const data = (await response.json().catch(() => null)) as { data?: { task_id?: string } } | null;
      const id = data?.data?.task_id;
      if (!response.ok || !id || !/^[\w-]{6,100}$/.test(id)) throw new Error("no task");
      return NextResponse.json({ ok: true, job: jobToken("self", id), caption });
    }
    const response = await call(`${svc.base}/${FAL_MODEL}`, {
      method: "POST",
      headers: falHeaders(svc),
      body: JSON.stringify({ ...fields, vocal_language: "en", thinking: true, num_outputs: 1 }),
    });
    const data = (await response.json().catch(() => null)) as { request_id?: string } | null;
    const id = data?.request_id;
    if (!response.ok || !id || !/^[\w-]{6,100}$/.test(id)) throw new Error("no request");
    return NextResponse.json({ ok: true, job: jobToken("fal", id), caption });
  } catch {
    refund(userId);
    return fail("The music model couldn't be reached. Try again in a moment.", 502);
  }
}
