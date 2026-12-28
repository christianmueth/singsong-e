import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { callLLMResult } from "@/lib/aiClient";
import {
  arrangeSchema,
  buildArrangeMessages,
  buildPartMessages,
  buildPlanMessages,
  parseArrangeRequest,
  parseArrangement,
  parseModelAnswer,
  parsePartRequest,
  parsePlan,
  parsePlanRequest,
  partSchema,
  PLAN_SCHEMA,
  type PartRequest,
  type PartResult,
} from "@/lib/timeline/generate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);

// A light per-user limit (per server instance) so one account can't run up the OpenAI bill.
// One action is one click: a part with its three versions, a whole song sketch (a plan plus its
// parts, sharing a sketch id), or a full song (an arrangement plus up to twelve parts).
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 20;
const SKETCH_CALLS = 6;
const SONG_CALLS = 14;
const recent = new Map<string, number[]>();
const sketches = new Map<string, { at: number; calls: number; cap: number }>();
function allow(userId: string, sketchId?: string, cap = SKETCH_CALLS) {
  const now = Date.now();
  for (const [id, sketch] of sketches) if (now - sketch.at > WINDOW_MS) sketches.delete(id);
  if (sketchId) {
    const sketch = sketches.get(`${userId}:${sketchId}`);
    if (sketch) {
      if (sketch.calls >= sketch.cap) return false;
      sketch.calls += 1;
      return true;
    }
  }
  const times = (recent.get(userId) ?? []).filter((time) => now - time < WINDOW_MS);
  if (times.length >= LIMIT) {
    recent.set(userId, times);
    return false;
  }
  times.push(now);
  recent.set(userId, times);
  if (sketchId) sketches.set(`${userId}:${sketchId}`, { at: now, calls: 1, cap });
  return true;
}

type Messages = ReturnType<typeof buildPartMessages>;

/**
 * Which model does what. Planning a song (plan, arrange) is a few calls that shape everything after,
 * so it can use a stronger model (OPENAI_PLAN_MODEL) while the many note-writing calls use
 * OPENAI_PART_MODEL. Both fall back to OPENAI_MODEL, then gpt-4o-mini.
 * scripts/compare-models.ts measures models on the same prompts to help choose.
 */
type Task = "plan" | "part";
const modelFor = (task: Task) => (task === "plan" ? process.env.OPENAI_PLAN_MODEL : process.env.OPENAI_PART_MODEL)?.trim() || undefined;

/** Calls the model with a strict schema; some models or providers reject that, so retry once in plain JSON mode. */
async function ask(messages: Messages, schema: unknown, temperature: number, task: Task) {
  const model = modelFor(task);
  let result = await callLLMResult(messages, 6000, temperature, { guidedJson: schema, timeoutMs: 55_000, model });
  if (!result.ok && result.reason === "HTTP_ERROR" && result.httpStatus === 400) {
    result = await callLLMResult(messages, 6000, 1, { responseFormat: { type: "json_object" }, timeoutMs: 55_000, model });
  }
  return result;
}

function failure(reason: string) {
  if (reason === "NOT_CONFIGURED") return NextResponse.json({ ok: false, error: "The AI isn't set up on the server yet." }, { status: 503 });
  if (reason === "TIMEOUT") return NextResponse.json({ ok: false, error: "The AI took too long. Try a shorter part." }, { status: 504 });
  return NextResponse.json({ ok: false, error: "The AI couldn't be reached. Try again in a moment." }, { status: 502 });
}

/**
 * Writes MIDI parts (notes, not audio) that follow the song's tempo, key, chords and other parts.
 * `mode: "plan"` instead plans a short song (tempo, key, chords and four parts) for "Start a song".
 */
export async function POST(req: Request) {
  let userId = "local";
  if (hasClerkEnv) {
    const session = await auth();
    if (!session.userId) return NextResponse.json({ ok: false, error: "Sign in to generate parts." }, { status: 401 });
    userId = session.userId;
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const sketchId = typeof body?.sketchId === "string" && /^[\w-]{8,64}$/.test(body.sketchId) ? body.sketchId : undefined;
  if (!allow(userId, sketchId, body?.mode === "arrange" ? SONG_CALLS : SKETCH_CALLS)) {
    return NextResponse.json({ ok: false, error: "That's a lot of AI requests in a short time. Wait a few minutes and try again." }, { status: 429 });
  }

  if (body?.mode === "plan") {
    const parsed = parsePlanRequest(body);
    if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
    const result = await ask(buildPlanMessages(parsed.request), PLAN_SCHEMA, 0.9, "plan");
    if (!result.ok) return failure(result.reason);
    const plan = parsePlan(result.content, parsed.request);
    if (!plan) return NextResponse.json({ ok: false, error: "The AI's plan couldn't be read. Try again." }, { status: 502 });
    return NextResponse.json({ ok: true, plan });
  }

  if (body?.mode === "arrange") {
    const parsed = parseArrangeRequest(body);
    if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
    const result = await ask(buildArrangeMessages(parsed.request), arrangeSchema(parsed.request.vocals), 0.9, "plan");
    if (!result.ok) return failure(result.reason);
    const arrangement = parseArrangement(result.content, parsed.request);
    if (!arrangement) return NextResponse.json({ ok: false, error: "The AI's song plan couldn't be read. Try again." }, { status: 502 });
    return NextResponse.json({ ok: true, arrangement });
  }

  const parsed = parsePartRequest(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const request: PartRequest = parsed.request;
  const count = request.versions ?? 1;
  const results = await Promise.all(Array.from({ length: count }, (_, variant) => ask(buildPartMessages(request, variant), partSchema(request), 0.8 + variant * 0.1, "part")));
  const versions: PartResult[] = [];
  for (const result of results) {
    if (!result.ok) continue;
    const answer = parseModelAnswer(result.content, request);
    if (answer && answer.notes.length) versions.push(answer);
  }
  if (!versions.length) {
    const firstFailure = results.find((result) => !result.ok);
    if (firstFailure && !firstFailure.ok) return failure(firstFailure.reason);
    return NextResponse.json({ ok: false, error: "The AI didn't return any usable notes. Try again, or describe the part differently." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, versions });
}
