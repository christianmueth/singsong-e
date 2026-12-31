/**
 * "Produce it": turns a SingSong-E song into a request for ACE-Step 1.5, an open-source (MIT) model
 * that generates finished, mixed audio (instruments and a sung vocal) from a style description and
 * lyrics. The editable song stays as it is; the produced audio comes back as a new track.
 *
 * The model runs on a RunPod Serverless endpoint (RUNPOD_API_KEY + RUNPOD_ENDPOINT_ID, the ComfyUI
 * ACE-Step 1.5 XL worker, billed only while a worker runs), on a server you run (the official
 * ACE-Step API, ACESTEP_API_URL), or on fal.ai's hosted copy (FAL_KEY). Pure functions here; the
 * HTTP calls are in runpod-produce.ts and the route.
 */
import { cleanForm, type SongForm } from "./arrange";

export type ProduceRequest = {
  title: string;
  /** One or two sentences on the style and feel, from the song's plan. */
  feel: string;
  /** What the parts are played on, in words ("recorded piano", "upright bass"). */
  instruments: string[];
  tempo: number;
  beatsPerBar: number;
  key: string;
  vocals: boolean;
  /** The song's lyrics with section headings ([Verse 1], [Chorus]...), when it has vocals. */
  lyrics: string;
  /** Seconds. */
  duration: number;
  /** The person's own description of the song ("a song that sounds like ..."), when known. */
  description?: string;
  /** The style sheet the song's parts were written to (groove, harmony, signature sounds, era). */
  style?: string;
  /** Section lengths in bars, as the song was arranged. */
  form?: SongForm;
  /** Set on the server: an instrumental's sections as suggested with its caption (else the default layout). */
  structure?: string[] | null;
  /** Set on the server: a sung song's section directions and instrumental break, suggested with its caption. */
  plan?: VocalPlan | null;
};

/**
 * How a sung song moves, section by section: one short direction per lyric section ("sparse",
 * "full band", "stripped back", "anthemic"), so no two sections sound alike, and an optional
 * instrumental break the genre uses ("Guitar Solo - expressive", "Sax Solo") after the bridge.
 */
export type VocalPlan = { marks: string[]; solo: string | null };

/** Bars the instrumental break adds to the song. */
export const SOLO_BARS = 8;

const sectionKind = (name: string) => (/chorus/.test(name) && !/pre/.test(name) ? "chorus" : /bridge/.test(name) ? "bridge" : /pre/.test(name) ? "pre-chorus" : /outro/.test(name) ? "outro" : /intro/.test(name) ? "intro" : "verse");

/** The kinds of the lyrics' sections in order ("verse", "chorus", ...), from their [headings]. */
export function lyricSections(lyrics: string): string[] {
  return lyrics
    .split(/\r?\n/)
    .map((line) => /^\s*\[([^\]]+)\]\s*$/.exec(line)?.[1].toLowerCase())
    .filter((name): name is string => Boolean(name))
    .map(sectionKind);
}

const MARK = /^[a-z][a-z0-9 '&/]{0,28}$/;
const SECTION_WORDS = /\b(verse|chorus|bridge|intro|outro|pre-chorus|vocals?|sing|lyrics?)\b/i;

/**
 * The plan from the caption answer, checked: one short direction (at most three words, no section
 * names) per lyric section, else no directions; a break tag of one or two parts that is not a
 * sung section, else none.
 */
export function cleanVocalPlan(value: unknown, sections: number): VocalPlan | null {
  if (!value || typeof value !== "object" || sections < 1) return null;
  const raw = value as { marks?: unknown; solo?: unknown };
  const marks = Array.isArray(raw.marks) ? raw.marks.map((mark) => (typeof mark === "string" ? mark.trim().toLowerCase().replace(/\s+/g, " ") : "")) : [];
  const usable = marks.length === sections && marks.every((mark) => MARK.test(mark) && mark.split(" ").length <= 3 && !SECTION_WORDS.test(mark));
  let solo = typeof raw.solo === "string" ? raw.solo.trim().replace(/^\[|\]$/g, "").trim() : "";
  if (!/^[A-Za-z][A-Za-z0-9 '&/]{0,30}( - [A-Za-z][A-Za-z0-9 '&/]{0,30})?$/.test(solo) || SECTION_WORDS.test(solo) || /^(none|no|n\/a)$/i.test(solo)) solo = "";
  if (!usable && !solo) return null;
  return { marks: usable ? marks : [], solo: solo ? solo.toLowerCase() : null };
}

/** The plan from the caption answer's JSON, or null. */
export function readVocalPlan(text: string, lyrics: string): VocalPlan | null {
  try {
    return cleanVocalPlan(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), lyricSections(lyrics).length);
  } catch {
    return null;
  }
}

/** Whether the plan's break has a place: it follows the bridge. */
const soloFits = (request: Pick<ProduceRequest, "lyrics">, plan?: VocalPlan | null) => Boolean(plan?.solo && lyricSections(request.lyrics).includes("bridge"));

/** The request with its plan; a break lengthens the song by its bars. */
export function withPlan(request: ProduceRequest, plan: VocalPlan | null): ProduceRequest {
  if (!plan) return { ...request, plan: null };
  const extra = soloFits(request, plan) ? Math.round((SOLO_BARS * request.beatsPerBar * 60) / request.tempo) : 0;
  return { ...request, plan, duration: Math.min(PRODUCE_MAX_SECONDS, request.duration + extra) };
}

/** An instrumental song's sections for the model, with energy marks, as the studio arranges it. */
export const INSTRUMENTAL_STRUCTURE = [
  "[Intro - atmospheric]",
  "[Verse - low energy]",
  "[Chorus - high energy]",
  "[Verse - building energy]",
  "[Chorus - high energy]",
  "[Breakdown]",
  "[Build]",
  "[Chorus - explosive]",
  "[Outro - fade out]",
];

/**
 * The model's suggested sections for an instrumental (for example a guitar solo for rock, a build and
 * drop for dance music), kept only if each is a plain [Section] or [Section - one modifier] tag.
 */
export function cleanStructure(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const tags = value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .map((item) => (/^\[.*\]$/.test(item) ? item : `[${item}]`))
    .filter((item) => /^\[[A-Za-z][A-Za-z0-9 '&/]{0,30}( - [A-Za-z][A-Za-z0-9 '&/]{0,30})?\]$/.test(item));
  if (!(tags.length >= 5 && tags.length <= 14 && tags.length === value.length)) return null;
  // The song always opens with an intro and ends with an outro, so it eases in and winds down
  // instead of starting or stopping mid-section.
  if (!/^\[(intro)\b/i.test(tags[0])) tags.unshift("[Intro - atmospheric]");
  if (!/^\[(outro|ending|coda)\b/i.test(tags[tags.length - 1])) tags.push("[Outro - fade out]");
  return tags.length > 14 ? [tags[0], ...tags.slice(tags.length - 13)] : tags;
}

/** An instrumental's "lyrics": its section tags alone, one block each, so the music moves through sections. */
export function instrumentalLyrics(structure?: string[] | null): string {
  return (structure?.length ? structure : INSTRUMENTAL_STRUCTURE).join("\n\n");
}

export const PRODUCE_MIN_SECONDS = 10;
export const PRODUCE_MAX_SECONDS = 600;

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max) : "");
const clamp = (value: unknown, low: number, high: number, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);

export function parseProduceRequest(body: unknown): { ok: true; request: ProduceRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send the song as JSON." };
  const raw = body as Record<string, unknown>;
  const vocals = raw.vocals === true;
  const lyrics = vocals ? clean(raw.lyrics, 4000) : "";
  if (vocals && !lyrics) return { ok: false, error: "The song has no lyrics yet. Write the full song with lyrics first, or produce it as pure music." };
  return {
    ok: true,
    request: {
      title: clean(raw.title, 80) || "Untitled",
      feel: clean(raw.feel, 400),
      instruments: Array.isArray(raw.instruments) ? raw.instruments.map((item) => clean(item, 60)).filter(Boolean).slice(0, 8) : [],
      tempo: Math.round(clamp(raw.tempo, 30, 300, 100)),
      beatsPerBar: raw.beatsPerBar === 3 ? 3 : raw.beatsPerBar === 6 ? 6 : raw.beatsPerBar === 2 ? 2 : 4,
      key: clean(raw.key, 30),
      vocals,
      lyrics,
      duration: Math.round(clamp(raw.duration, PRODUCE_MIN_SECONDS, PRODUCE_MAX_SECONDS, 120)),
      description: clean(raw.description, 300) || undefined,
      style: clean(raw.style, 600) || undefined,
      form: raw.form && typeof raw.form === "object" ? cleanForm(raw.form) : undefined,
    },
  };
}

/** "A minor" → "A Minor", "f# maj" → "F# Major", "Bbm" → "Bb Minor"; "" if it can't be read. */
export function aceKey(key: string): string {
  const match = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(.*)$/.exec(key);
  if (!match) return "";
  const root = match[1].toUpperCase() + (match[2] === "♯" ? "#" : match[2] === "♭" ? "b" : match[2]);
  const minor = /^(m(?!aj)|min|minor|aeolian|dorian|phrygian)/i.test(match[3].trim());
  return `${root} ${minor ? "Minor" : "Major"}`;
}

/**
 * The lyrics in ACE-Step's format: lower-case section tags ([verse], [chorus], [bridge]), with an
 * intro and outro around them. The title line before the first section is dropped. Each section
 * carries an energy mark so the song moves instead of staying at one level: the second verse
 * builds, choruses are high energy, the last one explosive, and the bridge drops back. Pure music
 * is "[Instrumental]".
 */
export function aceLyrics(lyrics: string, vocals: boolean, plan?: VocalPlan | null): string {
  if (!vocals || !lyrics.trim()) return "[Instrumental]";
  const kinds = lyricSections(lyrics);
  const choruses = kinds.filter((kind) => kind === "chorus").length;
  // The section directions from the song's plan, when it has one for every section.
  const marks = plan?.marks.length === kinds.length ? plan.marks : null;
  const solo = soloFits({ lyrics }, plan) ? plan!.solo : null;
  const out: string[] = ["[intro - atmospheric]", ""];
  let started = false;
  let index = 0;
  let verses = 0;
  let chorus = 0;
  let previous = "";
  let soloPlaced = false;
  const placeSolo = () => {
    if (solo && !soloPlaced && previous === "bridge") {
      // The break follows the bridge, before the last chorus: no lyric lines, the band plays.
      out.push("", `[${solo}]`);
      soloPlaced = true;
    }
  };
  for (const line of lyrics.split(/\r?\n/)) {
    const heading = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (heading) {
      const kind = sectionKind(heading[1].toLowerCase());
      let mark = "";
      if (kind === "verse") mark = verses++ > 0 ? " - building energy" : "";
      else if (kind === "chorus") mark = ++chorus === choruses && choruses > 1 ? " - explosive" : " - high energy";
      else if (kind === "bridge") mark = " - low energy";
      else if (kind === "pre-chorus") mark = " - building energy";
      if (marks) mark = ` - ${marks[index]}`;
      placeSolo();
      if (started) out.push("");
      out.push(`[${kind}${mark}]`);
      started = true;
      previous = kind;
      index += 1;
      continue;
    }
    if (started && line.trim()) out.push(line.trim());
  }
  if (!started) return "[Instrumental]";
  placeSolo();
  out.push("", "[outro - fade out]");
  return out.join("\n").slice(0, 4000);
}

/**
 * The messages that ask the language model for ACE-Step's style caption: genre, instruments, vocal
 * type, mood and production, never naming a real artist, band or song (so no one's voice or record
 * is imitated).
 */
export function captionMessages(request: ProduceRequest) {
  const system = [
    "You write the style caption for an AI music model that produces finished, mixed songs. The caption is what most shapes the result, and specific words beat vague ones: write it like a producer describing a real record in this genre to the band and engineer.",
    "Return JSON with `caption`: one comma-separated description of 50-75 words (under 480 characters) covering, in this order: the sub-genre and its era (for example 'late-1970s hard rock' or '2010s neo-soul'); the core instruments with how they are played and their tone (for example 'crunchy overdriven rhythm guitar riffs', 'tight punchy acoustic drums with a driving straight-eighth hi-hat', 'syncopated slap bass', 'warm Rhodes chords'); the groove and time feel (straight, swung, shuffled, half-time, four-on-the-floor); " +
      (request.vocals ? "the lead vocal (for example 'gritty male rock vocal, belted chorus' or 'warm breathy female vocal, stacked harmonies'); " : "") +
      "mood and energy; the production and mix texture (for example 'raw live-room sound', 'tape-saturated', 'wide polished modern mix'); and the arrangement arc (for example 'sparse intro, verses building into big anthemic choruses, a breakdown bridge, a guitar solo'), so the song is dynamic and develops instead of looping, opening with an intro that leads in the way the genre does (for example 'a soft atmospheric intro that gradually builds', 'a filtered intro that opens up', 'a lone guitar riff before the band kicks in') rather than starting at full force, and ending with a real outro that winds down and resolves to the home chord (for example 'a gentle outro that resolves on a final ringing chord') instead of stopping abruptly.",
    "Above all, the song must feel alive and keep developing, the way a real band plays it, never a loop of the same few bars: in the caption, say in time order how the arrangement changes (which instruments enter, drop out or swap: for example 'verses with only fingerpicked guitar and brushed drums, the chorus opens up with full drums, bass and organ, the bridge strips back to piano, the last chorus adds gang vocals and lead guitar fills'), and name the variation inside sections that keeps it moving (drum fills and turnarounds, countermelodies, call-and-response licks, riffs that change on the repeat, ad-libs, builds and stops).",
    "If the description names an artist, band or song, translate it into the sound that defines it: the sub-genre, era, instruments and playing techniques, groove, vocal style and production. Never write the name itself, of any real artist, band, producer or song.",
    "Don't put the tempo or key in the caption (they are set separately), don't combine conflicting styles, and don't lean on empty words like 'professional' or 'high quality'.",
    request.vocals
      ? `Also return \`marks\`: one short direction for each lyric section listed in the request, in that order (${lyricSections(request.lyrics).length} of them), each one to three plain words saying how the band plays that section, for example 'sparse', 'half-time', 'full band', 'stripped back', 'driving', 'anthemic', 'with gang vocals'. Make neighbouring sections differ, let the second verse play differently from the first, let the bridge contrast, and make the last chorus the biggest. No section names in them. Also return \`solo\`: an instrumental break the genre really uses, played after the bridge, as 'Name' or 'Name - one modifier' (for example 'Guitar Solo - expressive', 'Sax Solo', 'Piano Interlude', 'Synth Solo', 'Instrumental Break - building energy'), or an empty string when the genre wouldn't have one. If you choose one, mention that instrument's solo in the caption too, so the two agree.`
      : "The song is instrumental: no vocals. Also return `structure`: the song's sections in order as tags for the model, 7 to 11 of them, each '[Section]' or '[Section - one modifier]', following this layout: intro, verse, chorus, verse, chorus, bridge, last chorus, outro. Choose sections and modifiers the genre really uses: for example '[Guitar Solo - expressive]' or '[Breakdown]' for rock, '[Build]' and '[Drop - explosive]' for dance music, '[Piano Interlude]' for a ballad, '[Sax Solo]' for jazz or funk; modifiers such as 'low energy', 'building energy', 'high energy', 'explosive', 'atmospheric', 'stripped back', 'half-time', 'fade out'. Give neighbouring sections different modifiers, so the music keeps changing. Only one modifier per tag.",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `Title: ${request.title}.`,
    request.description ? `The person's description of the song: ${request.description}` : "",
    `Feel: ${request.feel || "not given"}.`,
    request.style ? `Style sheet the parts were written to: ${request.style}` : "",
    request.instruments.length ? `Instruments in the demo: ${request.instruments.join(", ")}.` : "",
    request.vocals && lyricSections(request.lyrics).length ? `Lyric sections, in order: ${lyricSections(request.lyrics).join(", ")}.` : "",
    request.form ? `Section lengths in bars: intro ${request.form.intro}, verses ${request.form.verse}, choruses ${request.form.chorus}, bridge ${request.form.bridge}, last chorus ${request.form.lastChorus}, outro ${request.form.outro}.` : "",
    `Tempo ${request.tempo} BPM, ${request.beatsPerBar === 3 ? "3/4 waltz time" : `${request.beatsPerBar}/4`}${request.key ? `, ${request.key}` : ""}.`,
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

export const CAPTION_SCHEMA = { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } } as const;

/** The caption answer's shape for an instrumental, which also suggests the song's sections. */
export const CAPTION_STRUCTURE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["caption", "structure"],
  properties: { caption: { type: "string" }, structure: { type: "array", items: { type: "string" } } },
} as const;

/** The caption answer's shape for a sung song: also each section's direction and an instrumental break. */
export const CAPTION_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["caption", "marks", "solo"],
  properties: { caption: { type: "string" }, marks: { type: "array", items: { type: "string" } }, solo: { type: "string" } },
} as const;

export const captionSchema = (request: Pick<ProduceRequest, "vocals">) => (request.vocals ? CAPTION_PLAN_SCHEMA : CAPTION_STRUCTURE_SCHEMA);

/** The suggested sections from the caption answer, or null when they are missing or malformed. */
export function readStructure(text: string): string[] | null {
  try {
    const data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { structure?: unknown };
    return cleanStructure(data.structure);
  } catch {
    return null;
  }
}

/** Removes "in the style of X"-type phrases and the empty list items they leave behind. */
function withoutArtists(text: string): string {
  return text
    .replace(/\b(in the style of|inspired by|sounds like|similar to)\b[^,.;]*/gi, "")
    .split(",")
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length > 1)
    .join(", ");
}

/** Used when the language model is not available: the plan's words, with artist-style phrases removed. */
export function fallbackCaption(request: ProduceRequest): string {
  const feel = withoutArtists(request.feel);
  return [feel, ...request.instruments, request.vocals ? "lead vocal" : "instrumental", "dynamic arrangement building from sparse verses to big choruses", "rich full mix"].filter(Boolean).join(", ").slice(0, 500);
}

/** Reads the caption answer; artist-style phrases are removed even here, as a second guard. */
export function readCaption(text: string): string {
  try {
    const data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { caption?: unknown };
    const caption = withoutArtists(clean(data.caption, 500));
    return caption.length >= 8 ? caption : "";
  } catch {
    return "";
  }
}

/** The common fields, in ACE-Step 1.5's terms. */
export function aceFields(request: ProduceRequest, caption: string) {
  return {
    prompt: caption.slice(0, 512),
    lyrics: request.vocals ? aceLyrics(request.lyrics, true, request.plan) : instrumentalLyrics(request.structure),
    duration: request.duration,
    bpm: request.tempo,
    key_scale: aceKey(request.key),
    time_signature: String(request.beatsPerBar),
  };
}

export type ProduceService = "runpod" | "fal" | "self";

/** A job id the browser can hand back: which service, and that service's id for the job. */
export function jobToken(kind: ProduceService, id: string) {
  return `${kind}:${id}`;
}

export function readJobToken(value: unknown): { kind: ProduceService; id: string } | null {
  if (typeof value !== "string") return null;
  const match = /^(runpod|fal|self):([\w-]{6,100})$/.exec(value);
  return match ? { kind: match[1] as ProduceService, id: match[2] } : null;
}

// ---------------------------------------------------------------------------------------------
// RunPod Serverless: the "ComfyUI ACE-Step 1.5 XL" worker (RyoheiTanaka/runpod-template-acestep15xl,
// v0.4.7). It runs a ComfyUI workflow in API format and returns the files it saved as base64.
// ---------------------------------------------------------------------------------------------

/** The keys ComfyUI's ACE-Step 1.5 text encoder accepts (anything else fails validation). */
const COMFY_ROOTS = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"];
const ENHARMONIC: Record<string, string> = { Cb: "B", Fb: "E", "E#": "F", "B#": "C" };
export const COMFY_DEFAULT_KEY = "C major";

/** "A minor" → "A minor", "f# maj" → "F# major", "Cb major" → "B major"; "C major" if it can't be read. */
export function comfyKeyscale(key: string): string {
  const ace = aceKey(key);
  if (!ace) return COMFY_DEFAULT_KEY;
  const [root, quality] = ace.split(" ");
  const named = ENHARMONIC[root] ?? root;
  return COMFY_ROOTS.includes(named) ? `${named} ${quality.toLowerCase()}` : COMFY_DEFAULT_KEY;
}

/** ComfyUI's time-signature choices are "2", "3", "4" and "6". */
export function comfyTimeSignature(beatsPerBar: number): "2" | "3" | "4" | "6" {
  return beatsPerBar === 2 ? "2" : beatsPerBar === 3 ? "3" : beatsPerBar === 6 ? "6" : "4";
}

/** The workflow's style tags: the caption, marked instrumental when there is no vocal. */
export function comfyTags(caption: string, vocals: boolean): string {
  const tags = caption.replace(/\s+/g, " ").trim();
  if (vocals || /\binstrumental\b/i.test(tags)) return tags.slice(0, 512);
  return `${tags.slice(0, 496)}${tags ? ", " : ""}instrumental`;
}

/**
 * The official "ACE-Step 1.5 XL Turbo: Text to Music" graph, exactly as the worker's own Hub test
 * runs it (.runpod/tests.json at v0.4.7), with the song's values filled in: style tags, lyrics,
 * tempo, length, meter and key. Turbo samples in 8 steps with cfg 1; those settings are unchanged.
 */
/** The LoadAudio node's file name in a remix workflow; the studio worker swaps in the downloaded clip. */
export const SOURCE_PLACEHOLDER = "__SINGSONG_SOURCE__";

/**
 * A remix built on the same graph, with the person's clip loaded and encoded:
 * - "remix": sampling starts from the clip (denoise below 1 keeps its melody and structure), and the
 *   planner's audio codes are off so they don't impose a new layout;
 * - "sound": a new song, with the clip as the reference for its sound (ComfyUI's ReferenceTimbreAudio).
 */
export type RemixOption = { kind: "remix" | "sound"; denoise: number };

export function buildRemixWorkflow(request: ProduceRequest, caption: string, seed: number, remix: RemixOption) {
  const base = buildAceStepXlWorkflow(request, caption, seed) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = { ...base };
  graph["11"] = { class_type: "LoadAudio", inputs: { audio: SOURCE_PLACEHOLDER } };
  graph["12"] = { class_type: "VAEEncodeAudio", inputs: { audio: ["11", 0], vae: ["2", 0] } };
  if (remix.kind === "remix") {
    // The structure comes from the clip; section tags would fight it.
    graph["5"] = { ...base["5"], inputs: { ...base["5"].inputs, generate_audio_codes: false, lyrics: request.vocals ? base["5"].inputs.lyrics : "[Instrumental]" } };
    graph["8"] = { ...base["8"], inputs: { ...base["8"].inputs, latent_image: ["12", 0], denoise: Math.min(0.95, Math.max(0.2, remix.denoise)) } };
    delete graph["7"];
  } else {
    graph["13"] = { class_type: "ReferenceTimbreAudio", inputs: { conditioning: ["5", 0], latent: ["12", 0] } };
    graph["8"] = { ...base["8"], inputs: { ...base["8"].inputs, positive: ["13", 0] } };
  }
  return graph;
}

export function buildAceStepXlWorkflow(request: ProduceRequest, caption: string, seed: number) {
  const seconds = request.duration;
  const safeSeed = Number.isSafeInteger(seed) && seed >= 0 ? seed : 0;
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: "acestep_v1.5_xl_turbo_bf16.safetensors", weight_dtype: "default" } },
    "2": { class_type: "VAELoader", inputs: { vae_name: "ace_1.5_vae.safetensors" } },
    "3": { class_type: "DualCLIPLoader", inputs: { clip_name1: "qwen_0.6b_ace15.safetensors", clip_name2: "qwen_4b_ace15.safetensors", type: "ace", device: "default" } },
    "4": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: 3 } },
    "5": {
      class_type: "TextEncodeAceStepAudio1.5",
      inputs: {
        clip: ["3", 0],
        tags: comfyTags(caption, request.vocals),
        // An instrumental gets its section tags alone (no lyric lines), so it moves through an intro,
        // verses, choruses and a bridge instead of looping one groove for the whole song.
        lyrics: request.vocals ? aceLyrics(request.lyrics, true, request.plan).replace(/^\[Instrumental\]$/, "") : instrumentalLyrics(request.structure),
        seed: safeSeed,
        bpm: Math.round(Math.min(300, Math.max(10, request.tempo))),
        duration: seconds,
        timesignature: comfyTimeSignature(request.beatsPerBar),
        language: "en",
        keyscale: comfyKeyscale(request.key),
        generate_audio_codes: true,
        cfg_scale: 2.0,
        // A little above the model's 0.85 default: the planner that lays out the song takes more
        // varied choices, so sections differ more instead of repeating.
        temperature: 0.95,
        top_p: 0.9,
        top_k: 0,
        min_p: 0.0,
      },
    },
    "6": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["5", 0] } },
    "7": { class_type: "EmptyAceStep1.5LatentAudio", inputs: { seconds, batch_size: 1 } },
    "8": {
      class_type: "KSampler",
      inputs: { model: ["4", 0], positive: ["5", 0], negative: ["6", 0], latent_image: ["7", 0], seed: safeSeed, steps: 8, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 },
    },
    "9": { class_type: "VAEDecodeAudio", inputs: { samples: ["8", 0], vae: ["2", 0] } },
    "10": { class_type: "SaveAudioMP3", inputs: { audio: ["9", 0], filename_prefix: "audio/singsong", quality: "V0" } },
  };
}

/** RunPod's job policy: give up on a job nobody picked up, and on one that runs far too long. */
export const RUNPOD_POLICY = {
  /** Milliseconds a worker may spend on the job (model loading on a cold worker included). */
  executionTimeout: 15 * 60 * 1000,
  /** Milliseconds the job lives from submission, waiting included; then RunPod drops it. */
  ttl: 30 * 60 * 1000,
} as const;

/** The body for POST /v2/{endpoint}/run. */
export function runpodRunBody(workflow: ReturnType<typeof buildAceStepXlWorkflow>) {
  return { input: { workflow }, policy: { ...RUNPOD_POLICY } };
}

/** What the studio shows: waiting in line, a worker starting up, the song being made, done, failed. */
export type ProduceState = "queued" | "initializing" | "generating" | "done" | "failed";

type RunpodWorkers = { idle?: number; ready?: number; running?: number; initializing?: number; throttled?: number; unhealthy?: number };

/**
 * A RunPod job's status in the studio's terms. While a job waits in the queue, the endpoint's
 * worker counts (GET /health, a plain read that starts nothing) tell whether a worker is starting
 * up for it (a cold start, which downloads the model) or every worker is busy.
 */
export function runpodState(status: unknown, workers?: RunpodWorkers | null): ProduceState {
  switch (status) {
    case "COMPLETED":
      return "done";
    case "IN_PROGRESS":
      return "generating";
    case "IN_QUEUE":
      if (!workers) return "queued";
      if ((workers.initializing ?? 0) > 0) return "initializing";
      // No worker at all yet: RunPod is about to start one.
      if ((workers.idle ?? 0) + (workers.ready ?? 0) + (workers.running ?? 0) === 0) return "initializing";
      return "queued";
    case "FAILED":
    case "CANCELLED":
    case "TIMED_OUT":
      return "failed";
    default:
      // Unknown and transitional states are treated as waiting; the browser asks again.
      return "queued";
  }
}

/** A plain-words reason for a failed RunPod job, for the person and for the server log. */
export function runpodFailure(job: { status?: unknown; error?: unknown; output?: unknown }): string {
  if (job.status === "CANCELLED") return "The song was cancelled.";
  if (job.status === "TIMED_OUT") return "The music studio took too long to start. Try again in a few minutes.";
  const output = job.output as { error?: unknown } | undefined;
  const detail = typeof job.error === "string" ? job.error : typeof output?.error === "string" ? output.error : "";
  if (/did not respond within/i.test(detail)) return "The music studio didn't start in time. Try again in a few minutes.";
  if (/rejected the workflow/i.test(detail)) return "The music model didn't accept this song's settings. Try again, or change the song a little.";
  if (/out of memory|CUDA/i.test(detail)) return "The music studio ran out of memory on this song. Try a shorter song.";
  return "The music model couldn't produce this song. Try again.";
}

/** Largest produced file accepted (bytes). A ten-minute MP3 at V0 is about 20 MB. */
export const PRODUCE_MAX_AUDIO_BYTES = 40 * 1024 * 1024;

export type RunpodAudio = { ok: true; bytes: Uint8Array; filename: string; contentType: string } | { ok: false; error: string; detail: string };

/** Reads an MP3 file's bytes; anything that doesn't look like MP3 audio is refused. */
function looksLikeMp3(bytes: Uint8Array) {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // "ID3" tag
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0; // MPEG frame sync
}

/**
 * The produced song from a COMPLETED job's output: the worker returns
 * { files: [{ kind: "audio", filename, size_bytes, data: <base64> }] }, or { error } when the
 * workflow failed. A file too large to inline comes back with an error and no data.
 */
export function readRunpodAudio(output: unknown): RunpodAudio {
  if (!output || typeof output !== "object") return { ok: false, error: "The music model returned nothing.", detail: "empty output" };
  const out = output as { error?: unknown; files?: unknown };
  if (typeof out.error === "string" && out.error) return { ok: false, error: runpodFailure({ output: out }), detail: out.error.slice(0, 500) };
  const files = Array.isArray(out.files) ? (out.files as Record<string, unknown>[]) : [];
  const audio = files.filter((file) => file && typeof file === "object" && (file.kind === "audio" || /\.(mp3|flac|wav|opus)$/i.test(String(file.filename ?? ""))));
  const usable = audio.find((file) => typeof file.data === "string" && file.data.length > 0);
  if (!usable) {
    const tooBig = audio.find((file) => typeof file.error === "string" && /exceeds/i.test(String(file.error)));
    if (tooBig) return { ok: false, error: "The produced song was too large to send back. Try a shorter song.", detail: String(tooBig.error).slice(0, 300) };
    const broken = audio.find((file) => typeof file.error === "string");
    return { ok: false, error: "The music model finished but returned no audio. Try again.", detail: broken ? String(broken.error).slice(0, 300) : `files: ${files.length}` };
  }
  const data = String(usable.data);
  // Base64 is 4 characters per 3 bytes: refuse oversized answers before decoding them.
  if (data.length > Math.ceil(PRODUCE_MAX_AUDIO_BYTES / 3) * 4) return { ok: false, error: "The produced song was too large. Try a shorter song.", detail: `base64 length ${data.length}` };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, error: "The music model returned unreadable audio. Try again.", detail: "not base64" };
  const bytes = Uint8Array.from(Buffer.from(data, "base64"));
  const filename = String(usable.filename ?? "song.mp3");
  if (/\.mp3$/i.test(filename) || !/\.\w+$/.test(filename)) {
    if (!looksLikeMp3(bytes)) return { ok: false, error: "The music model returned unreadable audio. Try again.", detail: "not mp3" };
    return { ok: true, bytes, filename, contentType: "audio/mpeg" };
  }
  const type = /\.flac$/i.test(filename) ? "audio/flac" : /\.wav$/i.test(filename) ? "audio/wav" : "audio/ogg";
  return { ok: true, bytes, filename, contentType: type };
}
