import { NextResponse } from "next/server";
import { generateMusicAudio } from "@/lib/musicGenerationClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type MusicGenerateRequest = {
  songType?: string;
  creativeDirection?: string;
  mood?: string;
  bpm?: number;
  keySignature?: string;
  durationSeconds?: number;
  seed?: number;
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as MusicGenerateRequest;
    const songType = clean(body.songType);
    const creativeDirection = clean(body.creativeDirection);
    const mood = clean(body.mood);
    const keySignature = clean(body.keySignature) || "C major";
    const bpm = clampNumber(Number(body.bpm || 110), 50, 220);
    const durationSeconds = clampNumber(Number(body.durationSeconds || 24), 8, 90);
    const seed = normalizeSeed(body.seed);

    if (!songType) {
      return NextResponse.json({ ok: false, error: "Song type is required." }, { status: 400 });
    }

    const prompt = [
      `Create an original instrumental music render for: ${songType}.`,
      `Mood: ${mood || songType}.`,
      `Creative direction: ${creativeDirection || "Keep it polished, original, and immediately listenable."}`,
      `Tempo: ${bpm} BPM.`,
      `Key signature target: ${keySignature}.`,
      `Duration target: ${durationSeconds} seconds.`,
      "Return playable audio only.",
    ].join(" ");

    const result = await generateMusicAudio({
      prompt,
      songType,
      creativeDirection,
      mood,
      bpm,
      keySignature,
      durationSeconds,
      seed,
    });

    if (!result.ok) {
      const status = result.reason === "NOT_CONFIGURED" ? 503 : result.reason === "TIMEOUT" ? 504 : 502;
      return NextResponse.json({ ok: false, error: result.message, code: result.reason, provider: result.provider || null }, { status });
    }

    return NextResponse.json({
      ok: true,
      provider: result.provider,
      audioUrl: result.audioUrl || null,
      audioBase64: result.audioBase64 || null,
      mimeType: result.mimeType || "audio/wav",
      seed: result.seed,
    });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Music generation failed." }, { status: 500 });
  }
}

function clean(value: unknown) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function clampNumber(value: number, min: number, max: number) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeSeed(value: unknown) {
  const seed = Number(value);
  if (!Number.isFinite(seed)) return Math.floor(Math.random() * 1_000_000_000);
  return Math.max(1, Math.floor(seed));
}