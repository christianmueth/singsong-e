/**
 * Tests for "Produce it" on RunPod Serverless: the workflow builder, job submission, status
 * polling, error handling, audio retrieval, the limits, and the route end to end against a fake
 * RunPod. No network: every RunPod call goes to a stand-in `fetch`.
 *
 * Run: npm run test:produce
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// The route reads these when it runs; set before it is imported. No database: memory limits.
process.env.RUNPOD_API_KEY = "rpa_test_key";
process.env.RUNPOD_ENDPOINT_ID = "abc123endpoint";
delete process.env.DATABASE_URL;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
delete process.env.OPENAI_API_KEY;
process.env.PRODUCE_PER_DAY = "3";

const produce = await import("../lib/timeline/produce");
const runpod = await import("../lib/timeline/runpod-produce");
const storeLib = await import("../lib/timeline/produce-store");

const song = (extra: Record<string, unknown> = {}) => {
  const parsed = produce.parseProduceRequest({
    title: "Paper Boats",
    feel: "warm acoustic pop, in the style of Some Artist, gentle and hopeful",
    instruments: ["recorded piano", "upright bass"],
    tempo: 92,
    beatsPerBar: 4,
    key: "A minor",
    vocals: true,
    lyrics: "Paper Boats\n[Verse 1]\nWe fold the night\n[Chorus]\nSail away",
    duration: 150,
    ...extra,
  });
  assert.ok(parsed.ok);
  return parsed.request;
};

// A small but real MP3 frame header followed by padding, as the worker would return it.
const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(2000, 7)]);
const ID3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(500, 1)]);

// ---------------------------------------------------------------------------------- workflow

test("workflow keeps the official XL Turbo graph and fills in the song", () => {
  const workflow = produce.buildAceStepXlWorkflow(song(), "warm acoustic pop, piano, upright bass, breathy female vocal", 1234);
  assert.deepEqual(Object.keys(workflow), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  assert.equal(workflow["1"].inputs.unet_name, "acestep_v1.5_xl_turbo_bf16.safetensors");
  assert.equal(workflow["2"].inputs.vae_name, "ace_1.5_vae.safetensors");
  assert.equal(workflow["3"].inputs.clip_name1, "qwen_0.6b_ace15.safetensors");
  assert.equal(workflow["3"].inputs.clip_name2, "qwen_4b_ace15.safetensors");
  assert.equal(workflow["4"].inputs.shift, 3);
  const text = workflow["5"].inputs;
  assert.equal(workflow["5"].class_type, "TextEncodeAceStepAudio1.5");
  assert.equal(text.tags, "warm acoustic pop, piano, upright bass, breathy female vocal");
  assert.match(text.lyrics, /^\[intro - atmospheric\]\n\n\[verse\]\nWe fold the night\n\n\[chorus - high energy\]\nSail away\n\n\[outro - fade out\]$/);
  assert.equal(text.bpm, 92);
  assert.equal(text.duration, 150);
  assert.equal(text.timesignature, "4");
  assert.equal(text.keyscale, "A minor");
  assert.equal(text.language, "en");
  assert.equal(text.seed, 1234);
  assert.equal(text.generate_audio_codes, true);
  assert.equal(workflow["7"].inputs.seconds, 150);
  const sampler = workflow["8"].inputs;
  assert.equal(sampler.steps, 8);
  assert.equal(sampler.cfg, 1);
  assert.equal(sampler.seed, 1234);
  assert.deepEqual(sampler.latent_image, ["7", 0]);
  assert.equal(workflow["10"].class_type, "SaveAudioMP3");
  assert.equal(workflow["10"].inputs.quality, "V0");
});

test("instrumental songs get section tags (no lyric lines) and an instrumental tag", () => {
  const workflow = produce.buildAceStepXlWorkflow(song({ vocals: false, lyrics: "" }), "lo-fi hip hop, mellow keys", 7);
  assert.equal(workflow["5"].inputs.lyrics, produce.INSTRUMENTAL_STRUCTURE.join("\n\n"));
  // The genre's own sections, when the caption model suggested a usable set.
  const rock = ["[Intro - atmospheric]", "[Verse]", "[Chorus - high energy]", "[Verse - building energy]", "[Chorus]", "[Guitar Solo - expressive]", "[Chorus - explosive]", "[Outro]"];
  const withSolo = produce.buildAceStepXlWorkflow({ ...song({ vocals: false, lyrics: "" }), structure: rock }, "hard rock", 7);
  assert.equal(withSolo["5"].inputs.lyrics, rock.join("\n\n"));
  assert.equal(workflow["5"].inputs.tags, "lo-fi hip hop, mellow keys, instrumental");
  assert.equal(produce.comfyTags("ambient, instrumental", false), "ambient, instrumental");
});

test("keys and meters map onto ComfyUI's allowed choices", () => {
  assert.equal(produce.comfyKeyscale("A minor"), "A minor");
  assert.equal(produce.comfyKeyscale("f# maj"), "F# major");
  assert.equal(produce.comfyKeyscale("Bbm"), "Bb minor");
  assert.equal(produce.comfyKeyscale("Cb major"), "B major");
  assert.equal(produce.comfyKeyscale("E# minor"), "F minor");
  assert.equal(produce.comfyKeyscale(""), "C major");
  assert.equal(produce.comfyKeyscale("modal-ish"), "C major");
  assert.equal(produce.comfyTimeSignature(3), "3");
  assert.equal(produce.comfyTimeSignature(6), "6");
  assert.equal(produce.comfyTimeSignature(5), "4");
  // Every key the encoder accepts, in its exact spelling.
  const roots = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"];
  for (const root of roots) {
    assert.equal(produce.comfyKeyscale(`${root} major`), `${root} major`);
    assert.equal(produce.comfyKeyscale(`${root} minor`), `${root} minor`);
  }
});

test("odd values are clamped, and a bad seed falls back to 0", () => {
  const request = { ...song(), tempo: 400 };
  const workflow = produce.buildAceStepXlWorkflow(request, "pop", -5);
  assert.equal(workflow["5"].inputs.bpm, 300);
  assert.equal(workflow["5"].inputs.seed, 0);
});

test("the /run body carries the workflow and a job policy", () => {
  const body = produce.runpodRunBody(produce.buildAceStepXlWorkflow(song(), "pop", 1));
  assert.ok(body.input.workflow["5"]);
  assert.equal(body.policy.executionTimeout, 15 * 60 * 1000);
  assert.equal(body.policy.ttl, 30 * 60 * 1000);
});

test("job tokens accept RunPod ids and nothing unsafe", () => {
  assert.deepEqual(produce.readJobToken("runpod:60902e6c-08a1-426e-9cb9-9eaec90f5e2b-u1"), { kind: "runpod", id: "60902e6c-08a1-426e-9cb9-9eaec90f5e2b-u1" });
  assert.equal(produce.readJobToken("runpod:../../etc"), null);
  assert.equal(produce.readJobToken("other:abcdefgh"), null);
});

// ---------------------------------------------------------------------------------- config

test("config needs both RunPod variables, and only https (or local) bases", () => {
  assert.equal(runpod.runpodConfig({ RUNPOD_API_KEY: "k" }), null);
  assert.equal(runpod.runpodConfig({ RUNPOD_ENDPOINT_ID: "abcd1234" }), null);
  assert.equal(runpod.runpodConfig({ RUNPOD_API_KEY: "k", RUNPOD_ENDPOINT_ID: "bad/id" }), null);
  assert.deepEqual(runpod.runpodConfig({ RUNPOD_API_KEY: " Bearer k ", RUNPOD_ENDPOINT_ID: "abcd1234" }), { base: "https://api.runpod.ai/v2/abcd1234", key: "k" });
  assert.equal(runpod.runpodConfig({ RUNPOD_API_KEY: "k", RUNPOD_ENDPOINT_ID: "abcd1234", RUNPOD_API_BASE: "http://evil.example" }), null);
  assert.equal(runpod.runpodConfig({ RUNPOD_API_KEY: "k", RUNPOD_ENDPOINT_ID: "abcd1234", RUNPOD_API_BASE: "http://127.0.0.1:3998/v2" })?.base, "http://127.0.0.1:3998/v2/abcd1234");
});

// ---------------------------------------------------------------------------------- client

type Call = { url: string; method: string; auth: string | null; body: unknown };
function fakeFetch(answer: (call: Call) => { status?: number; json?: unknown } | Promise<{ status?: number; json?: unknown }>) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const call: Call = { url: String(input), method: init?.method ?? "GET", auth: headers.get("authorization"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const reply = await answer(call);
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetcher, calls };
}
const config = { base: "https://api.runpod.ai/v2/abc123endpoint", key: "rpa_test_key" };

test("submission posts once to /run with Bearer auth and returns the id", async () => {
  const { fetcher, calls } = fakeFetch(() => ({ json: { id: "job-123456-u1", status: "IN_QUEUE" } }));
  const id = await runpod.submitRunpodJob(config, produce.buildAceStepXlWorkflow(song(), "pop", 1), fetcher);
  assert.equal(id, "job-123456-u1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.runpod.ai/v2/abc123endpoint/run");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].auth, "Bearer rpa_test_key");
  const body = calls[0].body as { input: { workflow: Record<string, unknown> }; policy: unknown };
  assert.ok(body.input.workflow["10"]);
  assert.ok(body.policy);
});

test("submission refusals throw with the HTTP status and are not retried", async () => {
  for (const status of [401, 429, 500]) {
    const { fetcher, calls } = fakeFetch(() => ({ status, json: { error: "nope" } }));
    await assert.rejects(runpod.submitRunpodJob(config, produce.buildAceStepXlWorkflow(song(), "pop", 1), fetcher), (error: unknown) => error instanceof runpod.RunpodError && error.httpStatus === status);
    assert.equal(calls.length, 1);
  }
  const { fetcher } = fakeFetch(() => ({ json: { status: "IN_QUEUE" } }));
  await assert.rejects(runpod.submitRunpodJob(config, produce.buildAceStepXlWorkflow(song(), "pop", 1), fetcher), /no job id/);
});

test("status reads the job, and a 404 means the job is gone", async () => {
  const { fetcher, calls } = fakeFetch((call) => (call.url.endsWith("/status/gone-123456") ? { status: 404, json: { error: "not found" } } : { json: { id: "job-123456", status: "IN_PROGRESS", delayTime: 31000 } }));
  const job = await runpod.getRunpodJob(config, "job-123456", fetcher);
  assert.equal(job?.status, "IN_PROGRESS");
  assert.equal(calls[0].url, "https://api.runpod.ai/v2/abc123endpoint/status/job-123456");
  assert.equal(calls[0].auth, "Bearer rpa_test_key");
  assert.equal(await runpod.getRunpodJob(config, "gone-123456", fetcher), null);
  const broken = fakeFetch(() => ({ status: 502, json: {} }));
  await assert.rejects(runpod.getRunpodJob(config, "job-123456", broken.fetcher), /status 502/);
});

test("worker counts come from /health, and a failure there is harmless", async () => {
  const { fetcher, calls } = fakeFetch(() => ({ json: { jobs: { inQueue: 1 }, workers: { idle: 0, initializing: 1, running: 0 } } }));
  const workers = await runpod.getRunpodWorkers(config, fetcher);
  assert.equal(workers?.initializing, 1);
  assert.equal(calls[0].method, "GET");
  assert.ok(calls[0].url.endsWith("/health"));
  assert.equal(await runpod.getRunpodWorkers(config, fakeFetch(() => ({ status: 500 })).fetcher), null);
});

test("cancel posts to /cancel", async () => {
  const { fetcher, calls } = fakeFetch(() => ({ json: { id: "job-123456", status: "CANCELLED" } }));
  assert.equal(await runpod.cancelRunpodJob(config, "job-123456", fetcher), true);
  assert.equal(calls[0].method, "POST");
  assert.ok(calls[0].url.endsWith("/cancel/job-123456"));
});

// ---------------------------------------------------------------------------------- states

test("RunPod states map onto the studio's states", () => {
  assert.equal(produce.runpodState("IN_QUEUE"), "queued");
  assert.equal(produce.runpodState("IN_QUEUE", { initializing: 1 }), "initializing");
  assert.equal(produce.runpodState("IN_QUEUE", { idle: 0, running: 0 }), "initializing");
  assert.equal(produce.runpodState("IN_QUEUE", { running: 2 }), "queued");
  assert.equal(produce.runpodState("IN_PROGRESS"), "generating");
  assert.equal(produce.runpodState("COMPLETED"), "done");
  for (const status of ["FAILED", "CANCELLED", "TIMED_OUT"]) assert.equal(produce.runpodState(status), "failed");
  assert.equal(produce.runpodState("SOMETHING_NEW"), "queued");
});

test("failures are explained in plain words", () => {
  assert.match(produce.runpodFailure({ status: "TIMED_OUT" }), /too long to start/);
  assert.match(produce.runpodFailure({ status: "CANCELLED" }), /cancelled/);
  assert.match(produce.runpodFailure({ status: "FAILED", output: { error: "ComfyUI did not respond within 900s (x)" } }), /didn't start in time/);
  assert.match(produce.runpodFailure({ status: "FAILED", output: { error: "ComfyUI rejected the workflow: {...}" } }), /didn't accept/);
  assert.match(produce.runpodFailure({ status: "FAILED", error: "CUDA out of memory" }), /ran out of memory/);
  assert.match(produce.runpodFailure({ status: "FAILED" }), /couldn't produce/);
});

// ---------------------------------------------------------------------------------- audio

test("audio is decoded from output.files", () => {
  const audio = produce.readRunpodAudio({ prompt_id: "p", files: [{ node_id: "10", kind: "audio", filename: "singsong_00001_.mp3", size_bytes: MP3.length, data: MP3.toString("base64") }] });
  assert.ok(audio.ok);
  if (audio.ok) {
    assert.equal(audio.contentType, "audio/mpeg");
    assert.equal(audio.bytes.length, MP3.length);
    assert.deepEqual(Buffer.from(audio.bytes.slice(0, 4)), MP3.subarray(0, 4));
  }
  const tagged = produce.readRunpodAudio({ files: [{ kind: "audio", filename: "a.mp3", data: ID3.toString("base64") }] });
  assert.ok(tagged.ok);
});

test("worker errors, oversize files and junk are refused", () => {
  const failed = produce.readRunpodAudio({ prompt_id: "p", error: "workflow failed", status: {} });
  assert.ok(!failed.ok);
  const tooBig = produce.readRunpodAudio({ files: [{ kind: "audio", filename: "a.mp3", size_bytes: 60_000_000, error: "60000000 bytes exceeds COMFY_MAX_INLINE_BYTES (50331648); returned by name only" }] });
  assert.ok(!tooBig.ok && /too large/.test(tooBig.error));
  const noFiles = produce.readRunpodAudio({ files: [] });
  assert.ok(!noFiles.ok && /no audio/.test(noFiles.error));
  const notMp3 = produce.readRunpodAudio({ files: [{ kind: "audio", filename: "a.mp3", data: Buffer.from("<html>hello</html>").toString("base64") }] });
  assert.ok(!notMp3.ok && /unreadable/.test(notMp3.error));
  const notBase64 = produce.readRunpodAudio({ files: [{ kind: "audio", filename: "a.mp3", data: "@@@not base64@@@" }] });
  assert.ok(!notBase64.ok);
  assert.ok(!produce.readRunpodAudio(null).ok);
  const huge = produce.readRunpodAudio({ files: [{ kind: "audio", filename: "a.mp3", data: "A".repeat(Math.ceil(produce.PRODUCE_MAX_AUDIO_BYTES / 3) * 4 + 8) }] });
  assert.ok(!huge.ok && /too large/.test(huge.error));
});

// ---------------------------------------------------------------------------------- limits

test("limits: per person per day, one at a time, everyone's cap and concurrency", async () => {
  let now = 1_000_000_000;
  const store = storeLib.memoryStore(() => now);
  const limits = { perUser: 2, dailyCap: 4, maxActive: 2 };
  const first = await store.reserve("ann", "runpod", limits);
  assert.ok(first.ok);
  assert.deepEqual(await store.reserve("ann", "runpod", limits), { ok: false, reason: "active" });
  if (first.ok) {
    await store.attach(first.id, "job-aaaaaa");
    assert.equal((await store.find("runpod", "job-aaaaaa"))?.clerkUserId, "ann");
    await store.update(first.id, { status: "done" });
  }
  assert.ok((await store.reserve("ann", "runpod", limits)).ok);
  assert.ok((await store.reserve("bob", "runpod", limits)).ok);
  // Ann's second song and Bob's are both in progress: the shared ceiling of 2 is reached.
  assert.deepEqual(await store.reserve("cy", "runpod", limits), { ok: false, reason: "busy" });
  now += storeLib.ACTIVE_MS + 1; // stale jobs stop counting as in progress
  assert.deepEqual(await store.reserve("ann", "runpod", limits), { ok: false, reason: "user" });
  assert.ok((await store.reserve("cy", "runpod", limits)).ok); // the 4th song of the day
  assert.deepEqual(await store.reserve("dan", "runpod", limits), { ok: false, reason: "everyone" });
  now += storeLib.DAY_MS; // a day later everything is free again
  const later = await store.reserve("dan", "runpod", limits);
  assert.ok(later.ok);
  if (later.ok) await store.release(later.id); // a refund frees the slot at once
  assert.ok((await store.reserve("dan", "runpod", limits)).ok);
});

test("limits are read from the environment", () => {
  assert.deepEqual(storeLib.produceLimits({}), { perUser: 2, dailyCap: 100, maxActive: 3 });
  assert.deepEqual(storeLib.produceLimits({}, true), { perUser: 20, perMonth: 120, dailyCap: 100, maxActive: 3 });
  assert.deepEqual(storeLib.produceLimits({ PRODUCE_PREMIUM_PER_DAY: "15", PRODUCE_PREMIUM_PER_MONTH: "90" }, true), { perUser: 15, perMonth: 90, dailyCap: 100, maxActive: 3 });
  assert.deepEqual(storeLib.produceLimits({ PRODUCE_PER_DAY: "2", PRODUCE_DAILY_CAP: "20", PRODUCE_MAX_ACTIVE: "1" }), { perUser: 2, dailyCap: 20, maxActive: 1 });
  assert.deepEqual(storeLib.produceLimits({ PRODUCE_PER_DAY: "junk" }).perUser, 2);
});

test("Premium's monthly allowance counts the last 30 days, in memory and in the database", async () => {
  let now = 2_000_000_000_000;
  const store = storeLib.memoryStore(() => now);
  const limits = { perUser: 2, perMonth: 3, dailyCap: 100, maxActive: 5 };
  for (let day = 0; day < 3; day++) {
    const reservation = await store.reserve("ann", "runpod", limits);
    assert.ok(reservation.ok);
    if (reservation.ok) await store.update(reservation.id, { status: "done" });
    now += storeLib.DAY_MS;
  }
  assert.deepEqual(await store.reserve("ann", "runpod", limits), { ok: false, reason: "month" });
  now += storeLib.MONTH_MS - 3 * storeLib.DAY_MS + 1; // the first song passes 30 days
  assert.ok((await store.reserve("ann", "runpod", limits)).ok);
  assert.equal(storeLib.decide({ mineToday: 0, everyoneToday: 0, mineActive: 0, everyoneActive: 0, mineMonth: 500 }, { perUser: 2, dailyCap: 9, maxActive: 9 }), true, "no monthly limit on the free plan");
});

test("the database store counts in one transaction and inserts a row", async () => {
  const rows: { id: string; clerkUserId: string; status: string; createdAt: Date }[] = [{ id: "r1", clerkUserId: "ann", status: "done", createdAt: new Date() }];
  const where = (filter: { clerkUserId?: string; status?: { in: string[] } }) => rows.filter((row) => (!filter.clerkUserId || row.clerkUserId === filter.clerkUserId) && (!filter.status || filter.status.in.includes(row.status)));
  const produceJob = {
    count: async ({ where: filter }: { where: { clerkUserId?: string; status?: { in: string[] } } }) => where(filter).length,
    create: async ({ data }: { data: { clerkUserId: string; status: string } }) => {
      const row = { id: `r${rows.length + 1}`, ...data, createdAt: new Date() };
      rows.push(row);
      return { id: row.id };
    },
  };
  let isolation = "";
  const client = { produceJob, $transaction: async (run: (tx: unknown) => Promise<unknown>, options: { isolationLevel: string }) => ((isolation = options.isolationLevel), run({ produceJob })) };
  const store = storeLib.prismaStore(client as never);
  const reservation = await store.reserve("ann", "runpod", { perUser: 2, dailyCap: 10, maxActive: 3 });
  assert.deepEqual(reservation, { ok: true, id: "r2" });
  assert.equal(isolation, "Serializable");
  assert.deepEqual(await store.reserve("ann", "runpod", { perUser: 2, dailyCap: 10, maxActive: 3 }), { ok: false, reason: "user" });
  const clash = storeLib.prismaStore({ $transaction: async () => Promise.reject(Object.assign(new Error("conflict"), { code: "P2034" })) } as never);
  assert.deepEqual(await clash.reserve("ann", "runpod", { perUser: 2, dailyCap: 10, maxActive: 3 }), { ok: false, reason: "busy" });
});

test("a missing table falls back to memory and says so once", async () => {
  const logs: string[] = [];
  const broken = { persistent: true, reserve: () => Promise.reject(Object.assign(new Error("no table"), { code: "P2021" })) } as unknown as storeLib.ProduceStore;
  const store = storeLib.fallbackStore(broken, storeLib.memoryStore(), (message) => logs.push(message));
  assert.ok((await store.reserve("ann", "runpod", { perUser: 1, dailyCap: 5, maxActive: 5 })).ok);
  assert.deepEqual(await store.reserve("ann", "runpod", { perUser: 1, dailyCap: 5, maxActive: 5 }), { ok: false, reason: "user" });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /prisma db push/);
  assert.equal(store.persistent, false);
});

// ---------------------------------------------------------------------------------- route

test("route: start → queued → initializing → generating → done, then audio download", async () => {
  const realFetch = globalThis.fetch;
  let polls = 0;
  let runs = 0;
  const seen: Call[] = [];
  const { fetcher } = fakeFetch((call) => {
    seen.push(call);
    if (!call.url.startsWith("https://api.runpod.ai/")) return { status: 503, json: { error: "offline in tests" } }; // the caption model
    if (call.url.endsWith("/run")) return { json: { id: `route-job-000${++runs}`, status: "IN_QUEUE" } };
    if (call.url.endsWith("/health")) return { json: { workers: polls === 1 ? { initializing: 1 } : { running: 1 } } };
    if (call.url.includes("/status/route-job-0001")) {
      polls += 1;
      if (polls <= 2) return { json: { id: "route-job-0001", status: "IN_QUEUE" } };
      if (polls === 3) return { json: { id: "route-job-0001", status: "IN_PROGRESS", delayTime: 95000 } };
      return { json: { id: "route-job-0001", status: "COMPLETED", output: { prompt_id: "p", files: [{ kind: "audio", filename: "singsong_00001_.mp3", data: MP3.toString("base64") }] } } };
    }
    if (call.url.includes("/cancel/")) return { json: { status: "CANCELLED" } };
    return { status: 404, json: {} };
  });
  globalThis.fetch = fetcher;
  try {
    const route = await import("../app/api/workspace/produce/route");
    const post = (body: unknown) => route.POST(new Request("http://localhost/api/workspace/produce", { method: "POST", body: JSON.stringify(body) }));

    const available = await (await route.GET(new Request("http://localhost/api/workspace/produce"))).json();
    assert.deepEqual(available, { ok: true, available: true, service: "runpod", remix: false });
    assert.equal(seen.length, 0, "checking availability must not contact RunPod");

    const start = await (await post({ mode: "start", title: "Paper Boats", feel: "warm pop", instruments: ["piano"], tempo: 92, beatsPerBar: 3, key: "Bb minor", vocals: false, duration: 60 })).json();
    assert.equal(start.ok, true);
    assert.equal(start.job, "runpod:route-job-0001");
    assert.equal(start.service, "runpod");
    const run = seen.find((call) => call.url.endsWith("/run"));
    assert.equal(run?.auth, "Bearer rpa_test_key");
    const text = (run?.body as { input: { workflow: Record<string, { inputs: Record<string, unknown> }> } }).input.workflow["5"].inputs;
    assert.equal(text.timesignature, "3");
    assert.equal(text.keyscale, "Bb minor");
    // The caption model is offline here, so the default section layout is used.
    assert.equal(text.lyrics, produce.INSTRUMENTAL_STRUCTURE.join("\n\n"));
    assert.match(String(text.tags), /\binstrumental\b/);
    assert.equal(text.duration, 60);
    assert.equal(JSON.stringify(start).includes("rpa_test_key"), false, "the key never reaches the browser");

    // One song at a time per person.
    const second = await post({ mode: "start", title: "x", vocals: false, duration: 30 });
    assert.equal(second.status, 429);

    const states: string[] = [];
    let done: { audioUrl?: string } = {};
    for (let i = 0; i < 4; i++) {
      const answer = await (await post({ mode: "status", job: start.job })).json();
      states.push(answer.status);
      if (answer.status === "done") done = answer;
    }
    assert.deepEqual(states, ["initializing", "queued", "generating", "done"]);
    assert.equal(seen.filter((call) => call.url.endsWith("/health")).length, 2, "worker counts only while queued");
    assert.equal(done.audioUrl, "/api/workspace/produce?job=runpod%3Aroute-job-0001");

    const audio = await route.GET(new Request(`http://localhost${done.audioUrl}`));
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual(Buffer.from(await audio.arrayBuffer()), MP3);

    // The song is finished, so the next one may start (and the daily count goes on).
    const next = await (await post({ mode: "start", title: "y", vocals: false, duration: 30 })).json();
    assert.equal(next.job, "runpod:route-job-0002");
    // Giving up on it cancels the RunPod job and frees the person's "one at a time" slot.
    const cancel = await (await post({ mode: "cancel", job: next.job })).json();
    assert.equal(cancel.ok, true);
    assert.ok(seen.some((call) => call.url.endsWith("/cancel/route-job-0002") && call.method === "POST"));
    const cancelled = await (await post({ mode: "status", job: next.job })).json();
    assert.deepEqual([cancelled.status, cancelled.error], ["failed", "The song was cancelled."]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("route: a failed job reports the reason; a refused submit is not counted", async () => {
  const realFetch = globalThis.fetch;
  let refuse = true;
  const { fetcher } = fakeFetch((call) => {
    if (!call.url.startsWith("https://api.runpod.ai/")) return { status: 503, json: {} };
    if (call.url.endsWith("/run")) return refuse ? { status: 500, json: { error: "boom" } } : { json: { id: "fail-job-0001", status: "IN_QUEUE" } };
    if (call.url.includes("/status/fail-job-0001")) return { json: { status: "FAILED", error: "ComfyUI rejected the workflow: bad keyscale" } };
    return { status: 404, json: {} };
  });
  globalThis.fetch = fetcher;
  try {
    const route = await import("../app/api/workspace/produce/route");
    const post = (body: unknown) => route.POST(new Request("http://localhost/api/workspace/produce", { method: "POST", body: JSON.stringify(body) }));
    const refused = await post({ mode: "start", title: "z", vocals: false, duration: 30 });
    assert.equal(refused.status, 502);
    refuse = false;
    const start = await (await post({ mode: "start", title: "z", vocals: false, duration: 30 })).json();
    // PRODUCE_PER_DAY is 3: two from the first test plus this one; the refused one wasn't counted.
    assert.equal(start.ok, true, JSON.stringify(start));
    const failed = await (await post({ mode: "status", job: start.job })).json();
    assert.equal(failed.status, "failed");
    assert.match(failed.error, /didn't accept/);
    const limit = await post({ mode: "start", title: "z", vocals: false, duration: 30 });
    assert.equal(limit.status, 429);
    assert.match((await limit.json()).error, /3 produced songs today/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
