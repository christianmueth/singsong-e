import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { callLLMResult } from "@/lib/aiClient";
import { buildPartMessages, parseModelAnswer, parsePartRequest, PART_SCHEMA } from "@/lib/timeline/generate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);

// A light per-user limit (per server instance) so one account can't run up the OpenAI bill.
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 20;
const recent = new Map<string, number[]>();
function allow(userId: string) {
  const now = Date.now();
  const times = (recent.get(userId) ?? []).filter((time) => now - time < WINDOW_MS);
  if (times.length >= LIMIT) {
    recent.set(userId, times);
    return false;
  }
  times.push(now);
  recent.set(userId, times);
  return true;
}

/** Writes a MIDI part (notes, not audio) that follows the song's tempo, key, chords and other parts. */
export async function POST(req: Request) {
  let userId = "local";
  if (hasClerkEnv) {
    const session = await auth();
    if (!session.userId) return NextResponse.json({ ok: false, error: "Sign in to generate parts." }, { status: 401 });
    userId = session.userId;
  }
  if (!allow(userId)) {
    return NextResponse.json({ ok: false, error: "That's a lot of parts in a short time. Wait a few minutes and try again." }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = parsePartRequest(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const request = parsed.request;
  const messages = buildPartMessages(request);

  let result = await callLLMResult(messages, 6000, 0.8, { guidedJson: PART_SCHEMA, timeoutMs: 60_000 });
  // Some models or providers reject strict schemas or a custom temperature: retry once with plain JSON mode.
  if (!result.ok && result.reason === "HTTP_ERROR" && result.httpStatus === 400) {
    result = await callLLMResult(messages, 6000, 1, { responseFormat: { type: "json_object" }, timeoutMs: 60_000 });
  }
  if (!result.ok) {
    if (result.reason === "NOT_CONFIGURED") return NextResponse.json({ ok: false, error: "The AI isn't set up on the server yet." }, { status: 503 });
    if (result.reason === "TIMEOUT") return NextResponse.json({ ok: false, error: "The AI took too long. Try a shorter part." }, { status: 504 });
    return NextResponse.json({ ok: false, error: "The AI couldn't be reached. Try again in a moment." }, { status: 502 });
  }

  const answer = parseModelAnswer(result.content, request);
  if (!answer || answer.notes.length === 0) {
    return NextResponse.json({ ok: false, error: "The AI didn't return any usable notes. Try again, or describe the part differently." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, notes: answer.notes, summary: answer.summary });
}
