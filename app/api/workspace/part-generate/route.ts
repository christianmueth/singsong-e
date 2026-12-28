import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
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
import { ask } from "@/lib/timeline/ask-model";
import { buildDesignMessages, cleanRequest, designSchema, parseDesign, registerCustomInstruments, sanitizeCustom, type CustomInstrument } from "@/lib/timeline/custom-instruments";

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

function failure(reason: string) {
  if (reason === "NOT_CONFIGURED") return NextResponse.json({ ok: false, error: "The AI isn't set up on the server yet." }, { status: 503 });
  if (reason === "TIMEOUT") return NextResponse.json({ ok: false, error: "The AI took too long. Try a shorter part." }, { status: 504 });
  return NextResponse.json({ ok: false, error: "The AI couldn't be reached. Try again in a moment." }, { status: 502 });
}

/**
 * Writes MIDI parts (notes, not audio) that follow the song's tempo, key, chords and other parts.
 * `mode: "plan"` instead plans a short song (tempo, key, chords and four parts) for "Start a song",
 * `mode: "arrange"` grows it into a full song, and `mode: "instrument"` finds or designs an instrument.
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

  // Instruments the person designed, used by this request: checked, then made known for this call.
  const customs = Array.isArray(body?.customs) ? body.customs.slice(0, 16).map(sanitizeCustom).filter((item): item is CustomInstrument => item !== null) : [];
  registerCustomInstruments(customs);

  if (body?.mode === "instrument") {
    const request = cleanRequest(body.name);
    if (!request) return NextResponse.json({ ok: false, error: "Describe the instrument in a few words." }, { status: 400 });
    const result = await ask(buildDesignMessages(request), designSchema(), 0.5, "plan");
    if (!result.ok) return failure(result.reason);
    const design = parseDesign(result.content, request);
    if (!design) return NextResponse.json({ ok: false, error: "The AI couldn't design that sound. Try describing it differently." }, { status: 502 });
    return NextResponse.json({ ok: true, design });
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
