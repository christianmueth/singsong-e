/**
 * Compares AI models on the timeline's music prompts: the same 20 requests (5 song plans, 15 parts)
 * go to each model, and the answers are scored and saved as MIDI files to listen to.
 *
 *   OPENAI_API_KEY=... npx tsx scripts/compare-models.ts gpt-4o-mini gpt-4.1-mini gpt-4.1
 *   (PowerShell: $env:OPENAI_API_KEY="..."; npx tsx scripts/compare-models.ts gpt-4o-mini gpt-4.1)
 *
 * Options: --quick (6 requests), --out <folder> (default scripts/out). OPENAI_BASE_URL is honoured.
 * It uses the same prompts, schemas and parsing as the app (lib/timeline/generate.ts).
 *
 * Scores, per model (higher is better unless noted):
 *   ok          answers that parsed into a usable part or plan
 *   in key      melodic notes inside the key's scale
 *   on chord    notes starting on a beat that belong to that bar's chord (bass, chords, melody)
 *   in range    notes inside the instrument's comfortable range
 *   fills bars  bars that have at least one note
 *   plan ok     plans with a tempo, 8 known chords and valid instruments before any repair
 *   time        seconds per request (lower is better); tokens for cost (prices change, so none are assumed)
 * The numbers catch broken or off-key output; whether a part is musical still needs listening, which
 * is what the MIDI files are for.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPartMessages, buildPlanMessages, parseModelAnswer, parsePlan, partSchema, PLAN_SCHEMA, type PartRequest, type PlanRequest } from "../lib/timeline/generate";
import { getInstrument, isDrumKit, isInstrument } from "../lib/timeline/instruments";
import type { Note } from "../lib/timeline/model";
import { chordTones, parseKey, scaleOf } from "../lib/timeline/theory";

type Messages = { role: string; content: string }[];
type Answer = { ok: boolean; text: string; ms: number; tokensIn: number; tokensOut: number; error?: string };

const args = process.argv.slice(2);
const quick = args.includes("--quick");
const outIndex = args.indexOf("--out");
const outRoot = outIndex >= 0 ? args[outIndex + 1] : join("scripts", "out");
const models = args.filter((arg, index) => !arg.startsWith("--") && (outIndex < 0 || index !== outIndex + 1));
const apiKey = process.env.OPENAI_API_KEY?.trim();
const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
if (!apiKey || models.length === 0) {
  console.log("Usage: OPENAI_API_KEY=... npx tsx scripts/compare-models.ts <model> [<model> ...] [--quick] [--out folder]");
  process.exit(1);
}

/* ---------- The requests ---------- */

const BASE = { tempo: 96, beatsPerBar: 4, bars: 8 };
const POP = { key: "C major", chords: ["C", "G", "Am", "F", "C", "G", "F", "G"] };
const MINOR = { key: "A minor", chords: ["Am", "F", "C", "G", "Am", "F", "E", "E"] };
const JAZZ = { key: "F major", chords: ["Gm7", "C7", "Fmaj7", "Dm7", "Gm7", "C7", "Fmaj7", "Fmaj7"] };

const PLANS: { name: string; request: PlanRequest }[] = [
  { name: "plan-lofi", request: { prompt: "Rainy late-night lo-fi", beatsPerBar: 4, bars: 8, tempo: 120, tempoLocked: false } },
  { name: "plan-synthwave", request: { prompt: "Driving 80s synthwave", beatsPerBar: 4, bars: 8, tempo: 120, tempoLocked: false } },
  { name: "plan-folk", request: { prompt: "Warm acoustic folk, campfire", beatsPerBar: 4, bars: 8, tempo: 120, tempoLocked: false } },
  { name: "plan-trap", request: { prompt: "Dark trap beat with 808s", beatsPerBar: 4, bars: 8, tempo: 120, tempoLocked: false } },
  { name: "plan-fit", request: { prompt: "Upbeat pop chorus", beatsPerBar: 4, bars: 8, tempo: 104, tempoLocked: true, ...POP } },
];

const part = (name: string, request: Omit<PartRequest, "tempo" | "beatsPerBar" | "bars"> & Partial<PartRequest>) => ({ name, request: { ...BASE, ...request } as PartRequest });
const POP_BASS: Note[] = POP.chords.flatMap((chord, bar) => [0, 2].map((beat) => ({ pitch: 36 + chordTones(chord)[0], start: bar * 4 + beat, length: 1.5, velocity: 100 })));
const PARTS = [
  part("drums-pop", { prompt: "A steady pop beat with a fill in the last bar", instrument: "drums" }),
  part("drums-hiphop", { prompt: "Laid-back boom-bap hip-hop beat, swung hats", instrument: "drums", tempo: 88 }),
  part("drums-808", { prompt: "Trap beat with rolling hi-hats", instrument: "drums808", tempo: 140 }),
  part("bass-pop", { prompt: "Simple root-note bassline that locks with the kick", instrument: "fingerbass", ...POP }),
  part("bass-funk", { prompt: "Funky syncopated bassline with octave jumps", instrument: "fingerbass", ...MINOR }),
  part("bass-jazz", { prompt: "Walking bass, quarter notes", instrument: "upright", ...JAZZ, tempo: 120 }),
  part("chords-piano", { prompt: "Piano chords, whole notes with gentle voicings", instrument: "piano", ...POP }),
  part("chords-epiano", { prompt: "Electric piano comping, syncopated", instrument: "keys", ...JAZZ, tempo: 120 }),
  part("chords-strings", { prompt: "Sustained string pad, smooth voice leading", instrument: "strings", ...MINOR }),
  part("chords-guitar", { prompt: "Strummed acoustic guitar, eighth notes", instrument: "steelguitar", ...POP }),
  part("melody-hook", { prompt: "A catchy, singable hook that repeats with a variation", instrument: "lead", ...POP }),
  part("melody-flute", { prompt: "A gentle flute melody, lots of space", instrument: "flute", ...MINOR }),
  part("melody-sax", { prompt: "Bluesy sax line over the changes", instrument: "sax", ...JAZZ, tempo: 120 }),
  part("auto-counter", { prompt: "A countermelody that answers the bass", instrument: "auto", ...POP, context: [{ instrument: "fingerbass", name: "bass", notes: POP_BASS }] }),
  part("auto-texture", { prompt: "Something dreamy to fill the background", instrument: "auto", ...MINOR }),
];

const cases = quick ? [PLANS[0], PLANS[4], PARTS[0], PARTS[3], PARTS[6], PARTS[10]] : [...PLANS, ...PARTS];

/* ---------- Calling a model (same request shape as lib/aiClient) ---------- */

async function call(model: string, messages: Messages, schema: unknown, temperature: number): Promise<Answer> {
  let reasoning = /^(o\d|gpt-[5-9])/i.test(model);
  let format: unknown = { type: "json_schema", json_schema: { name: "output", strict: true, schema } };
  const started = Date.now();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const body = { model, messages, response_format: format, ...(reasoning ? { max_completion_tokens: 6000 } : { max_tokens: 6000, temperature }) };
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    } catch (error) {
      return { ok: false, text: "", ms: Date.now() - started, tokensIn: 0, tokensOut: 0, error: String(error) };
    }
    if (response.ok) {
      const data = (await response.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      return { ok: true, text: data.choices?.[0]?.message?.content ?? "", ms: Date.now() - started, tokensIn: data.usage?.prompt_tokens ?? 0, tokensOut: data.usage?.completion_tokens ?? 0 };
    }
    const error = await response.text();
    if (response.status === 400 && !reasoning && /max_tokens|temperature|unsupported_(parameter|value)/i.test(error)) reasoning = true;
    else if (response.status === 400 && (format as { type: string }).type === "json_schema") format = { type: "json_object" };
    else return { ok: false, text: "", ms: Date.now() - started, tokensIn: 0, tokensOut: 0, error: `${response.status} ${error.slice(0, 200)}` };
  }
  return { ok: false, text: "", ms: Date.now() - started, tokensIn: 0, tokensOut: 0, error: "gave up after retries" };
}

/* ---------- Scoring ---------- */

const pc = (pitch: number) => ((pitch % 12) + 12) % 12;
const share = (count: number, total: number) => (total ? count / total : NaN);

function scorePart(notes: Note[], request: PartRequest, instrument: string) {
  const drums = isDrumKit(instrument);
  const def = getInstrument(instrument);
  const bars = new Set(notes.map((note) => Math.floor(note.start / request.beatsPerBar)));
  const result: Record<string, number> = { notes: notes.length, fillsBars: share(bars.size, request.bars) };
  if (drums) return result;
  const key = parseKey(request.key);
  const scale = key ? new Set(scaleOf(key)) : null;
  result.inRange = share(notes.filter((note) => note.pitch >= def.range[0] && note.pitch <= def.range[1]).length, notes.length);
  if (scale) result.inKey = share(notes.filter((note) => scale.has(pc(note.pitch))).length, notes.length);
  if (request.chords?.length) {
    const onBeat = notes.filter((note) => Math.abs(note.start - Math.round(note.start)) < 0.01);
    const fits = onBeat.filter((note) => {
      const chord = request.chords![Math.floor(note.start / request.beatsPerBar) % request.chords!.length];
      return chordTones(chord).includes(pc(note.pitch));
    });
    result.onChord = share(fits.length, onBeat.length);
  }
  return result;
}

function rawPlanOk(text: string) {
  try {
    const raw = JSON.parse(text) as { tempo?: unknown; chords?: unknown; parts?: { instrument?: unknown }[] };
    return typeof raw.tempo === "number" && Array.isArray(raw.chords) && raw.chords.length === 8 && raw.chords.every((chord) => typeof chord === "string" && chordTones(chord).length > 0) && Array.isArray(raw.parts) && raw.parts.length === 4 && raw.parts.every((item) => isInstrument(item.instrument));
  } catch {
    return false;
  }
}

/* ---------- MIDI files, to listen to the answers ---------- */

function midiFile(tracks: { notes: Note[]; drums: boolean }[], tempo: number) {
  const ppq = 480;
  const vlq = (value: number) => {
    const bytes = [value & 0x7f];
    while ((value >>= 7)) bytes.unshift((value & 0x7f) | 0x80);
    return bytes;
  };
  const chunk = (type: string, data: number[]) => [...Buffer.from(type), (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255, ...data];
  const microseconds = Math.round(60_000_000 / tempo);
  const body = tracks.map((track, index) => {
    const channel = track.drums ? 9 : index;
    const events = track.notes.flatMap((note) => [
      { tick: Math.round(note.start * ppq), data: [0x90 | channel, note.pitch, Math.max(1, Math.min(127, note.velocity))] },
      { tick: Math.round((note.start + note.length) * ppq), data: [0x80 | channel, note.pitch, 0] },
    ]);
    events.sort((a, b) => a.tick - b.tick || a.data[0] - b.data[0]);
    const data: number[] = index === 0 ? [0, 0xff, 0x51, 3, (microseconds >> 16) & 255, (microseconds >> 8) & 255, microseconds & 255] : [];
    let last = 0;
    for (const event of events) {
      data.push(...vlq(event.tick - last), ...event.data);
      last = event.tick;
    }
    data.push(0, 0xff, 0x2f, 0);
    return chunk("MTrk", data);
  });
  return Buffer.from([...chunk("MThd", [0, 1, 0, tracks.length, ppq >> 8, ppq & 255]), ...body.flat()]);
}

/* ---------- Run ---------- */

async function pool<T>(items: (() => Promise<T>)[], size: number) {
  const results: T[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await items[index]();
    }
  }));
  return results;
}

type Row = { model: string; name: string; ok: boolean; ms: number; tokensIn: number; tokensOut: number; scores: Record<string, number>; error?: string };

async function runCase(model: string, item: (typeof cases)[number], folder: string): Promise<Row> {
  const isPlan = item.name.startsWith("plan");
  if (isPlan) {
    const request = item.request as PlanRequest;
    const answer = await call(model, buildPlanMessages(request) as Messages, PLAN_SCHEMA, 0.9);
    const plan = answer.ok ? parsePlan(answer.text, request) : null;
    if (plan) writeFileSync(join(folder, `${item.name}.json`), JSON.stringify(plan, null, 2));
    return { model, name: item.name, ok: Boolean(plan), ms: answer.ms, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut, scores: { planOk: rawPlanOk(answer.text) ? 1 : 0 }, error: answer.error };
  }
  const request = item.request as PartRequest;
  const answer = await call(model, buildPartMessages(request, 0) as Messages, partSchema(request), 0.8);
  const result = answer.ok ? parseModelAnswer(answer.text, request) : null;
  if (!result || result.notes.length === 0) return { model, name: item.name, ok: false, ms: answer.ms, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut, scores: {}, error: answer.error ?? "no usable notes" };
  const tracks = [{ notes: result.notes, drums: isDrumKit(result.instrument) }, ...(request.context ?? []).map((context) => ({ notes: context.notes, drums: isDrumKit(context.instrument) }))];
  writeFileSync(join(folder, `${item.name}.mid`), midiFile(tracks, request.tempo));
  return { model, name: item.name, ok: true, ms: answer.ms, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut, scores: scorePart(result.notes, request, result.instrument) };
}

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const root = join(outRoot, `compare-${stamp}`);
  const jobs: (() => Promise<Row>)[] = [];
  for (const model of models) {
    const folder = join(root, model.replace(/[^\w.-]/g, "_"));
    mkdirSync(folder, { recursive: true });
    for (const item of cases) jobs.push(() => runCase(model, item, folder));
  }
  console.log(`Running ${cases.length} requests on ${models.length} model(s)…`);
  const rows = await pool(jobs, 4);
  const mean = (values: number[]) => {
    const real = values.filter((value) => Number.isFinite(value));
    return real.length ? real.reduce((sum, value) => sum + value, 0) / real.length : NaN;
  };
  const pct = (value: number) => (Number.isFinite(value) ? `${Math.round(value * 100)}%` : "–");
  const lines = ["| model | ok | in key | on chord | in range | fills bars | plan ok | time | tokens in/out |", "|---|---|---|---|---|---|---|---|---|"];
  for (const model of models) {
    const mine = rows.filter((row) => row.model === model);
    const done = mine.filter((row) => row.ok);
    const score = (name: string) => pct(mean(done.map((row) => row.scores[name] ?? NaN)));
    lines.push(`| ${model} | ${done.length}/${mine.length} | ${score("inKey")} | ${score("onChord")} | ${score("inRange")} | ${score("fillsBars")} | ${score("planOk")} | ${(mean(mine.map((row) => row.ms)) / 1000).toFixed(1)} s | ${Math.round(mean(mine.map((row) => row.tokensIn)))}/${Math.round(mean(mine.map((row) => row.tokensOut)))} |`);
  }
  const failures = rows.filter((row) => !row.ok).map((row) => `- ${row.model} ${row.name}: ${row.error ?? "unusable answer"}`);
  const report = [`# Model comparison, ${stamp}`, "", ...lines, "", failures.length ? "Failures:" : "No failures.", ...failures, "", `MIDI files and plans: ${root}`].join("\n");
  writeFileSync(join(root, "report.md"), report);
  writeFileSync(join(root, "results.json"), JSON.stringify(rows, null, 2));
  console.log(`\n${report}`);
}

void main();
