/**
 * "Produce it": turns a SingSong-E song into a request for ACE-Step 1.5, an open-source (MIT) model
 * that generates finished, mixed audio (instruments and a sung vocal) from a style description and
 * lyrics. The editable song stays as it is; the produced audio comes back as a new track.
 *
 * The model runs either on a server you run (the official ACE-Step API, ACESTEP_API_URL) or on
 * fal.ai's hosted copy of the same model (FAL_KEY). Pure functions here; the HTTP calls are in the
 * route.
 */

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
};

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
 * intro and outro around them. The title line before the first section is dropped. Pure music is
 * "[Instrumental]".
 */
export function aceLyrics(lyrics: string, vocals: boolean): string {
  if (!vocals || !lyrics.trim()) return "[Instrumental]";
  const out: string[] = ["[intro]", ""];
  let started = false;
  for (const line of lyrics.split(/\r?\n/)) {
    const heading = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (heading) {
      const name = heading[1].toLowerCase();
      const tag = /chorus/.test(name) ? "chorus" : /bridge/.test(name) ? "bridge" : /pre/.test(name) ? "pre-chorus" : /outro/.test(name) ? "outro" : /intro/.test(name) ? "intro" : "verse";
      if (started) out.push("");
      out.push(`[${tag}]`);
      started = true;
      continue;
    }
    if (started && line.trim()) out.push(line.trim());
  }
  if (!started) return "[Instrumental]";
  out.push("", "[outro]");
  return out.join("\n").slice(0, 4000);
}

/**
 * The messages that ask the language model for ACE-Step's style caption: genre, instruments, vocal
 * type, mood and production, never naming a real artist, band or song (so no one's voice or record
 * is imitated).
 */
export function captionMessages(request: ProduceRequest) {
  const system = [
    "You write the style caption for an AI music model that produces finished, mixed songs.",
    "Return JSON with `caption`: one comma-separated description of at most 60 words covering genre and sub-genre, the main instruments, " +
      (request.vocals ? "the lead vocal (for example 'warm breathy female pop vocal' or 'gritty male rock vocal'), " : "") +
      "mood, energy and the production (for example 'polished modern pop production, wide stereo, punchy drums').",
    "Never name a real artist, band, producer or song, even if the description mentions one: describe the sound in words instead.",
    request.vocals ? "" : "The song is instrumental: no vocals.",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `Title: ${request.title}.`,
    `Feel: ${request.feel || "not given"}.`,
    request.instruments.length ? `Instruments in the demo: ${request.instruments.join(", ")}.` : "",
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
  return [feel, ...request.instruments, request.vocals ? "lead vocal" : "instrumental", "polished professional production"].filter(Boolean).join(", ").slice(0, 500);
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
    lyrics: aceLyrics(request.lyrics, request.vocals),
    duration: request.duration,
    bpm: request.tempo,
    key_scale: aceKey(request.key),
    time_signature: String(request.beatsPerBar),
  };
}

/** A job id the browser can hand back: which service, and that service's id for the job. */
export function jobToken(kind: "fal" | "self", id: string) {
  return `${kind}:${id}`;
}

export function readJobToken(value: unknown): { kind: "fal" | "self"; id: string } | null {
  if (typeof value !== "string") return null;
  const match = /^(fal|self):([\w-]{6,100})$/.exec(value);
  return match ? { kind: match[1] as "fal" | "self", id: match[2] } : null;
}
