import { NextResponse } from "next/server";
import { chatV1 } from "@/lib/aiGateway";
import { buildWorkspaceConstitutionPrompt } from "@/lib/workspaceConstitution";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SongStudioRequest = {
  songType?: string;
  creativeDirection?: string;
};

const songDraftSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "genre",
    "mood",
    "bpm",
    "keySignature",
    "hook",
    "sonicPalette",
    "lyricsSections",
    "arrangementSections",
    "productionChecklist",
    "mixChecklist",
    "artworkDirection",
  ],
  properties: {
    title: { type: "string" },
    genre: { type: "string" },
    mood: { type: "string" },
    bpm: { type: "number" },
    keySignature: { type: "string" },
    hook: { type: "string" },
    sonicPalette: { type: "array", minItems: 3, maxItems: 6, items: { type: "string" } },
    lyricsSections: {
      type: "array",
      minItems: 3,
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "lyrics"],
        properties: {
          section: { type: "string" },
          lyrics: { type: "string" },
        },
      },
    },
    arrangementSections: {
      type: "array",
      minItems: 3,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "bars", "notes"],
        properties: {
          section: { type: "string" },
          bars: { type: "number" },
          notes: { type: "string" },
        },
      },
    },
    productionChecklist: { type: "array", minItems: 3, maxItems: 7, items: { type: "string" } },
    mixChecklist: { type: "array", minItems: 3, maxItems: 7, items: { type: "string" } },
    artworkDirection: { type: "string" },
  },
} as const;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SongStudioRequest;
    const songType = clean(body.songType);
    const creativeDirection = clean(body.creativeDirection);

    if (!songType) {
      return NextResponse.json({ ok: false, error: "Song type is required." }, { status: 400 });
    }

    let draft: unknown;

    try {
      const response = await chatV1({
        allowUnauthenticated: true,
        disableOpenAICompat: true,
        temperature: 0.8,
        max_output_tokens: 1400,
        structured_output: { type: "json_schema", name: "song_studio_draft", schema: songDraftSchema },
        messages: [
          {
            role: "system",
            content: buildWorkspaceConstitutionPrompt([
              "You are drafting an original song inside a premium music production workspace.",
              "Return an editable production brief for a new, original song concept.",
              "Do not imitate a named artist, band, or copyrighted song.",
              "Lyrics should be concise, original, and usable as a starting draft rather than a finished record.",
              "Arrangement and production notes should be practical for a real editing session.",
            ]),
          },
          {
            role: "user",
            content: [
              `Type of song: ${songType}`,
              `Creative direction: ${creativeDirection || "Keep it commercially focused but original."}`,
              "Return a premium studio draft with lyrics, arrangement, sonic palette, production tasks, mix notes, and artwork direction.",
            ].join("\n\n"),
          },
        ],
      });

      draft = response.output_json && typeof response.output_json === "object"
        ? response.output_json
        : buildFallbackDraft(songType, creativeDirection);
    } catch {
      draft = buildFallbackDraft(songType, creativeDirection);
    }

    return NextResponse.json({ ok: true, draft });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Song generation failed." }, { status: 500 });
  }
}

function clean(value: unknown) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function buildFallbackDraft(songType: string, creativeDirection: string) {
  const titleSeed = songType.split(/\s+/).slice(0, 3).map(capitalize).join(" ");
  return {
    title: titleSeed ? `${titleSeed} Afterglow` : "Midnight Afterglow",
    genre: songType,
    mood: inferMood(songType, creativeDirection),
    bpm: inferBpm(songType),
    keySignature: inferKey(songType),
    hook: `Keep the ${songType} energy immediate, emotional, and memorable from the first chorus.`,
    sonicPalette: [
      "Focused lead vocal with layered doubles",
      "Defined low end that stays clean in the chorus",
      "One signature texture that carries the identity of the track",
    ],
    lyricsSections: [
      {
        section: "Verse 1",
        lyrics: "Streetlights fold into the rear-view glow\nYou say nothing, but I know where this could go\nEvery signal blurs and every window bends\nWe keep driving circles trying not to end",
      },
      {
        section: "Pre-Chorus",
        lyrics: "Hold the tension for a beat longer\nLet the silence make the chorus stronger",
      },
      {
        section: "Chorus",
        lyrics: "We burn bright in the afterglow\nHalf let go, half impossible\nIf this fades, let it fade in gold\nStill alive in the afterglow",
      },
    ],
    arrangementSections: [
      { section: "Intro", bars: 8, notes: "Introduce the signature texture before the drums fully arrive." },
      { section: "Verse 1", bars: 16, notes: "Keep the groove restrained so the chorus expands clearly." },
      { section: "Pre-Chorus", bars: 8, notes: "Thin the low end slightly and build tension with automation." },
      { section: "Chorus", bars: 16, notes: "Open the stereo field and commit to the main hook immediately." },
    ],
    productionChecklist: [
      "Define one lead texture that appears in the intro and chorus.",
      "Shape verse drums to leave headroom for chorus lift.",
      "Add a post-chorus ear-candy moment worth repeating later.",
    ],
    mixChecklist: [
      "Keep the vocal forward without masking the hook texture.",
      "Control low-mid buildup between the bass and main pad.",
      "Let the chorus widen without washing out the center image.",
    ],
    artworkDirection: `Build a cover concept that matches ${songType} with a clean focal subject, strong contrast, and a cinematic sense of motion.${creativeDirection ? ` ${creativeDirection}` : ""}`,
  };
}

function inferMood(songType: string, creativeDirection: string) {
  const text = `${songType} ${creativeDirection}`.toLowerCase();
  if (/(sad|moody|dark|melanch)/.test(text)) return "brooding and intimate";
  if (/(summer|dance|club|pop|party)/.test(text)) return "bright and high-energy";
  if (/(cinematic|epic|anthem)/.test(text)) return "big and dramatic";
  return "focused and emotionally direct";
}

function inferBpm(songType: string) {
  const text = songType.toLowerCase();
  if (/(ballad|slow|sad)/.test(text)) return 78;
  if (/(house|dance|club)/.test(text)) return 124;
  if (/(drill|trap)/.test(text)) return 142;
  if (/(rock|punk)/.test(text)) return 132;
  return 110;
}

function inferKey(songType: string) {
  const text = songType.toLowerCase();
  if (/(sad|dark|moody|minor)/.test(text)) return "A minor";
  if (/(bright|summer|major|happy)/.test(text)) return "D major";
  return "C major";
}

function capitalize(value: string) {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}