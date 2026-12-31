/**
 * Remix: the settings, the workflow sent to the studio worker, and the route from upload to the
 * finished remix against a fake RunPod and storage. No network.
 *
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

// Blob storage talks to its API with its own HTTP client: a local stand-in records the requests.
const blobRequests: { method: string; url: string; body: string }[] = [];
const blobServer = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    blobRequests.push({ method: req.method ?? "", url: req.url ?? "", body });
    // Deletes succeed; storing a produced song is refused at once (the route falls back to streaming it).
    if (req.method === "POST" && req.url?.includes("delete")) return res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { code: "bad_request", message: "test" } }));
  });
});
await new Promise<void>((resolve) => blobServer.listen(0, "127.0.0.1", resolve));
const address = blobServer.address();
process.env.VERCEL_BLOB_API_URL = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
test.after(() => blobServer.close());

process.env.RUNPOD_API_KEY = "rpa_test_key";
process.env.RUNPOD_ENDPOINT_ID = "abc123endpoint";
process.env.RUNPOD_STEMS_SHARED = "1";
process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_store123_secretpart";
delete process.env.DATABASE_URL;
delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.PREMIUM_EMAILS;

const produce = await import("../lib/timeline/produce");
const remix = await import("../lib/timeline/remix");

const settings = (extra: Record<string, unknown> = {}) => {
  const parsed = remix.parseRemixSettings({ kind: "remix", closeness: "close", style: "1980s synthwave", seconds: 95.4, tempo: 120, beatsPerBar: 4, key: "A minor", title: "Night Drive", ...extra });
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return parsed.settings;
};

test("remix settings are checked and kept in bounds", () => {
  assert.equal(settings().seconds, 95);
  assert.equal(settings({ closeness: "weird" }).closeness, "balanced");
  assert.equal(settings({ kind: "sound" }).kind, "sound");
  assert.equal(settings({ vocals: true, lyrics: "" }).vocals, false, "no lyrics, nothing to sing");
  assert.equal(settings({ vocals: true, lyrics: "[Verse]\nla" }).vocals, true);
  assert.equal(remix.parseRemixSettings({ style: "", seconds: 30 }).ok, false);
  assert.equal(remix.parseRemixSettings({ style: "jazz", seconds: 5 }).ok, false, "too short");
  assert.equal(remix.parseRemixSettings({ style: "jazz", seconds: remix.REMIX_MAX_SECONDS + 30 }).ok, false, "too long");
});

test("a remix starts from the clip; borrowing its sound uses it as the sound reference", () => {
  const request = remix.remixRequest(settings());
  assert.match(request.description!, /keeping its melody and structure/);
  const close = produce.buildRemixWorkflow(request, "synthwave", 7, { kind: "remix", denoise: remix.CLOSENESS_DENOISE.close });
  assert.deepEqual(close["11"], { class_type: "LoadAudio", inputs: { audio: produce.SOURCE_PLACEHOLDER } });
  assert.deepEqual(close["12"].inputs, { audio: ["11", 0], vae: ["2", 0] });
  assert.deepEqual(close["8"].inputs.latent_image, ["12", 0]);
  assert.equal(close["8"].inputs.denoise, 0.5);
  assert.equal(close["5"].inputs.generate_audio_codes, false);
  assert.equal(close["5"].inputs.lyrics, "[Instrumental]");
  assert.equal(close["5"].inputs.duration, 95);
  assert.equal(close["7"], undefined, "no empty latent");
  const sound = produce.buildRemixWorkflow(remix.remixRequest(settings({ kind: "sound" })), "synthwave", 7, { kind: "sound", denoise: 0.65 });
  assert.deepEqual(sound["13"], { class_type: "ReferenceTimbreAudio", inputs: { conditioning: ["5", 0], latent: ["12", 0] } });
  assert.deepEqual(sound["8"].inputs.positive, ["13", 0]);
  assert.deepEqual(sound["8"].inputs.latent_image, ["7", 0]);
  assert.equal(sound["8"].inputs.denoise, 1);
  // The studio worker gets the clip's link alongside the workflow.
  const body = remix.remixJobBody(close, "https://store123.public.blob.vercel-storage.com/remix-in/t.wav");
  assert.equal(body.input.task, "remix");
  assert.ok(body.policy.executionTimeout > 0);
});

test("remix is offered only with the studio worker and storage", () => {
  assert.ok(remix.remixConfig());
  assert.equal(remix.remixConfig({ ...process.env, RUNPOD_STEMS_SHARED: "" }), null);
  assert.equal(remix.remixConfig({ ...process.env, BLOB_READ_WRITE_TOKEN: "" }), null);
  assert.equal(remix.remixUrl("Store123", "t1"), "https://store123.public.blob.vercel-storage.com/remix-in/t1.wav");
  assert.match(remix.remixFailure("ComfyUI rejected the workflow: __SINGSONG_SOURCE__ not found")!, /latest SingSong studio image/);
  assert.match(remix.remixFailure("node ReferenceTimbreAudio does not exist")!, /Remix it/);
  assert.equal(remix.remixFailure("something else"), null);
});

type Call = { url: string; method: string; body: unknown };

test("route: upload → start → done, with the clip deleted afterwards", async () => {
  const realFetch = globalThis.fetch;
  const calls: Call[] = [];
  let polls = 0;
  const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(800, 7)]);
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    let body: unknown;
    try {
      body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    } catch {
      body = init?.body;
    }
    calls.push({ url, method: init?.method ?? "GET", body });
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/run")) return reply({ id: "remix-job-0001", status: "IN_QUEUE" });
    if (url.includes("/status/remix-job-0001")) {
      polls += 1;
      return polls < 2 ? reply({ status: "IN_PROGRESS" }) : reply({ status: "COMPLETED", output: { files: [{ kind: "audio", filename: "r.mp3", data: MP3.toString("base64") }] } });
    }
    return reply({ error: "offline in tests" }, 503); // the caption model and Blob storage
  }) as typeof fetch;
  try {
    const route = await import("../app/api/workspace/produce/route");
    const post = async (body: unknown) => (await route.POST(new Request("http://localhost/api/workspace/produce", { method: "POST", body: JSON.stringify(body) }))).json();

    const available = await (await route.GET(new Request("http://localhost/api/workspace/produce"))).json();
    assert.equal(available.remix, true);

    assert.equal((await post({ mode: "remix-upload", bytes: remix.REMIX_MAX_UPLOAD_BYTES + 1 })).ok, false, "too large");
    const upload = await post({ mode: "remix-upload", bytes: 5_000_000 });
    assert.equal(upload.ok, true, JSON.stringify(upload));
    assert.equal(upload.pathname, `remix-in/${upload.ticket}.wav`);
    assert.match(upload.token, /^vercel_blob_client_/);

    const wrong = await post({ mode: "remix-start", ticket: upload.ticket, url: "https://evil.example/a.wav", remix: settings() });
    assert.equal(wrong.ok, false, "only the uploaded clip");

    const again = await post({ mode: "remix-upload", bytes: 5_000_000 });
    const url = `https://store123.public.blob.vercel-storage.com/remix-in/${again.ticket}.wav`;
    const start = await post({ mode: "remix-start", ticket: again.ticket, url, remix: { ...settings(), closeness: "loose" } });
    assert.equal(start.ok, true, JSON.stringify(start));
    assert.equal(start.job, "runpod:remix-job-0001");
    const run = calls.find((call) => call.url.endsWith("/run"))!.body as { input: { task: string; source_url: string; workflow: Record<string, { inputs: Record<string, unknown> }> } };
    assert.equal(run.input.task, "remix");
    assert.equal(run.input.source_url, url);
    assert.equal(run.input.workflow["8"].inputs.denoise, 0.8);
    assert.equal(run.input.workflow["11"].inputs.audio, produce.SOURCE_PLACEHOLDER);

    assert.equal((await post({ mode: "status", job: start.job })).status, "generating");
    const done = await post({ mode: "status", job: start.job });
    assert.equal(done.status, "done");
    assert.ok(blobRequests.some((request) => request.url.includes("delete") && request.body.includes(`remix-in/${again.ticket}.wav`)), "the uploaded clip is deleted");
    assert.equal(calls.filter((call) => call.url.includes("vercel")).length, 0, "nothing reaches the real storage");

    const cancelled = await post({ mode: "remix-cancel", ticket: again.ticket });
    assert.equal(cancelled.ok, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});
