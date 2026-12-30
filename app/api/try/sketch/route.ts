import { NextResponse } from "next/server";
import { ask } from "@/lib/timeline/ask-model";
import { buildPartMessages, buildPlanMessages, parseModelAnswer, parsePlan, parsePlanRequest, partSchema, PLAN_SCHEMA, SKETCH_BARS, type ContextPart, type PartRequest, type SongPlan } from "@/lib/timeline/generate";
import type { TrySketch } from "@/lib/timeline/try-sketch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The public "try it" sketch: no account needed, so it is limited more tightly than the studio.
 * One sketch is a plan plus four parts (five small model calls). Limits are kept in memory per
 * server instance: a few sketches per visitor (by IP) a day, and a daily cap for everyone.
 * TRY_SKETCH_PER_IP and TRY_SKETCH_DAILY_CAP change them; TRY_SKETCH_DISABLED=1 turns it off.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const perIp = () => Math.max(1, Number(process.env.TRY_SKETCH_PER_IP) || 3);
const dailyCap = () => Math.max(1, Number(process.env.TRY_SKETCH_DAILY_CAP) || 150);
const visitors = new Map<string, number[]>();
let today = { start: Date.now(), count: 0 };

function take(ip: string): "ok" | "visitor" | "everyone" {
  const now = Date.now();
  if (now - today.start > DAY_MS) today = { start: now, count: 0 };
  if (today.count >= dailyCap()) return "everyone";
  for (const [key, times] of visitors) if (times.every((time) => now - time > DAY_MS)) visitors.delete(key);
  const times = (visitors.get(ip) ?? []).filter((time) => now - time < DAY_MS);
  if (times.length >= perIp()) return "visitor";
  times.push(now);
  visitors.set(ip, times);
  today.count += 1;
  return "ok";
}

/** Gives the use back when nothing could be made, so a failure doesn't cost a try. */
function refund(ip: string) {
  visitors.get(ip)?.pop();
  today.count = Math.max(0, today.count - 1);
}

const clientIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

async function writePart(plan: SongPlan, role: SongPlan["parts"][number], context: ContextPart[]) {
  const request: PartRequest = {
    prompt: `${role.description}${plan.feel ? ` The song: ${plan.feel}` : ""}`,
    instrument: role.instrument,
    tempo: plan.tempo,
    beatsPerBar: plan.beatsPerBar,
    bars: SKETCH_BARS,
    key: plan.key,
    chords: plan.chords,
    context,
    fitKey: true,
    role: role.role,
    style: plan.style || undefined,
  };
  const result = await ask(buildPartMessages(request, 0), partSchema(request), 0.8, "part", 25_000);
  if (!result.ok) return null;
  const answer = parseModelAnswer(result.content, request);
  return answer?.notes.length ? { role: role.role, instrument: role.instrument, notes: answer.notes } : null;
}

export async function POST(req: Request) {
  if (process.env.TRY_SKETCH_DISABLED === "1") return fail("Trying without an account is paused right now. Sign up free to use the studio.", 503);
  // Only this site's own pages may call it.
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return fail("Not allowed.", 403);

  const body = (await req.json().catch(() => null)) as { prompt?: unknown } | null;
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim().slice(0, 300) : "";
  if (!prompt) return fail("Describe the song in a few words.", 400);
  const parsed = parsePlanRequest({ mode: "plan", prompt, beatsPerBar: 4, bars: SKETCH_BARS, tempo: 120, tempoLocked: false, meterLocked: false });
  if (!parsed.ok) return fail(parsed.error, 400);

  const ip = clientIp(req);
  const allowed = take(ip);
  if (allowed === "visitor") return fail(`That's ${perIp()} sketches today, the most you can make without an account. Sign up free to keep going, and to open your sketch in the studio.`, 429);
  if (allowed === "everyone") return fail("Lots of people are trying SingSong-E today, so the free tries are used up. Sign up free to use the studio.", 429);

  const planned = await ask(buildPlanMessages(parsed.request), PLAN_SCHEMA, 0.9, "plan", 20_000);
  const plan = planned.ok ? parsePlan(planned.content, parsed.request) : null;
  if (!plan) {
    refund(ip);
    return fail(planned.ok ? "The AI's plan couldn't be read. Try again." : "The AI couldn't be reached. Try again in a moment.", 502);
  }
  // Drums and chords first (in parallel), then bass and melody, which hear them.
  const byRole = (role: string) => plan.parts.find((part) => part.role === role);
  const first = await Promise.all((["drums", "chords"] as const).map((role) => (byRole(role) ? writePart(plan, byRole(role)!, []) : null)));
  const heard: ContextPart[] = first.filter((part) => part !== null).map((part) => ({ instrument: part.instrument, name: part.role, notes: part.notes }));
  const second = await Promise.all((["bass", "melody"] as const).map((role) => (byRole(role) ? writePart(plan, byRole(role)!, heard) : null)));
  const parts = [...first, ...second].filter((part) => part !== null);
  if (!parts.length) {
    refund(ip);
    return fail("The AI couldn't write the parts. Try again in a moment.", 502);
  }
  const sketch: TrySketch = { plan: { title: plan.title, tempo: plan.tempo, beatsPerBar: plan.beatsPerBar, key: plan.key, chords: plan.chords, feel: plan.feel, style: plan.style, prompt }, parts };
  return NextResponse.json({ ok: true, sketch, left: Math.max(0, perIp() - (visitors.get(ip)?.length ?? 0)) });
}
