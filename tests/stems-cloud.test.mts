/**
 * Tests for stem splitting on a cloud GPU: storage links, the job body, reading the worker's
 * output, separate limits from "Produce it", and the route end to end against a fake RunPod and
 * a fake Vercel Blob. No network. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// @vercel/blob makes its own requests (not through fetch): a local stand-in for its API.
const blobRequests: { url: string; method: string; auth: string | undefined; body: unknown }[] = [];
const blobServer = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    blobRequests.push({ url: req.url ?? "", method: req.method ?? "", auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});
await new Promise<void>((resolve) => blobServer.listen(0, "127.0.0.1", resolve));
process.env.VERCEL_BLOB_API_URL = `http://127.0.0.1:${(blobServer.address() as { port: number }).port}`;
blobServer.unref();

const BLOB = "vercel_blob_rw_store123_supersecretvalue";
process.env.RUNPOD_API_KEY = "rpa_test_key";
process.env.RUNPOD_STEMS_ENDPOINT_ID = "stems42endpoint";
process.env.BLOB_READ_WRITE_TOKEN = BLOB;
process.env.STEMS_PER_DAY = "3";
delete process.env.RUNPOD_ENDPOINT_ID;
delete process.env.DATABASE_URL;
delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

const cloud = await import("../lib/timeline/stems-cloud");
const storeLib = await import("../lib/timeline/produce-store");
const HOST = "https://store123.public.blob.vercel-storage.com";

// ------------------------------------------------------------------------------- pure parts

test("config needs the RunPod key, the stems endpoint and the Blob token", () => {
  const env = { RUNPOD_API_KEY: "k", RUNPOD_STEMS_ENDPOINT_ID: "abcd1234", BLOB_READ_WRITE_TOKEN: BLOB };
  assert.deepEqual(cloud.stemsConfig(env)?.storeId, "store123");
  assert.equal(cloud.stemsConfig(env)?.runpod.base, "https://api.runpod.ai/v2/abcd1234");
  assert.equal(cloud.stemsConfig({ ...env, BLOB_READ_WRITE_TOKEN: undefined }), null);
  assert.equal(cloud.stemsConfig({ ...env, RUNPOD_STEMS_ENDPOINT_ID: undefined }), null);
  assert.equal(cloud.stemsConfig({ ...env, RUNPOD_API_KEY: undefined }), null);
  assert.equal(cloud.stemsConfig({ ...env, BLOB_READ_WRITE_TOKEN: "nonsense" }), null);
  // The song endpoint is a different setting: it doesn't switch stems on by itself...
  const song = { RUNPOD_API_KEY: "k", RUNPOD_ENDPOINT_ID: "song1234", BLOB_READ_WRITE_TOKEN: BLOB };
  assert.equal(cloud.stemsConfig(song), null);
  // ...only when it runs the combined studio worker and that's said.
  assert.equal(cloud.stemsConfig({ ...song, RUNPOD_STEMS_SHARED: "1" })?.runpod.base, "https://api.runpod.ai/v2/song1234");
  assert.equal(cloud.stemsConfig({ ...song, RUNPOD_STEMS_SHARED: "true" })?.runpod.base, "https://api.runpod.ai/v2/song1234");
  assert.equal(cloud.stemsConfig({ ...song, RUNPOD_STEMS_SHARED: "0" }), null);
  // An endpoint of its own wins.
  assert.equal(cloud.stemsConfig({ ...env, RUNPOD_ENDPOINT_ID: "song1234", RUNPOD_STEMS_SHARED: "1" })?.runpod.base, "https://api.runpod.ai/v2/abcd1234");
});

test("a shared endpoint still on the song-only worker gets a plain explanation", () => {
  const read = cloud.readStemsOutput({ status: "ready", comfyui: { system: {} }, usage: "POST {...}" }, "store123");
  assert.ok(!read.ok && /doesn't have the stem splitter/.test(read.error));
});

test("only links into this app's own store are accepted", () => {
  assert.ok(cloud.isOwnBlobUrl(`${HOST}/stems-out/a/vocals.mp3`, "store123"));
  assert.ok(cloud.isOwnBlobUrl(`${HOST.toUpperCase().replace("HTTPS", "https")}/x.mp3`, "store123"));
  for (const url of [`http://store123.public.blob.vercel-storage.com/x.mp3`, "https://other.public.blob.vercel-storage.com/x.mp3", "https://store123.public.blob.vercel-storage.com.evil.example/x.mp3", "https://user:pw@store123.public.blob.vercel-storage.com/x", "not a url", 42]) {
    assert.ok(!cloud.isOwnBlobUrl(url, "store123"), String(url));
  }
  assert.ok(cloud.isBlobAt(`${HOST}/stems-in/abc.wav`, "store123", "stems-in/abc.wav"));
  assert.ok(!cloud.isBlobAt(`${HOST}/stems-in/other.wav`, "store123", "stems-in/abc.wav"));
});

test("each split gets its own paths, and the job body carries one upload target per stem", () => {
  const id = cloud.splitId(() => "1234-abcd-5678");
  assert.equal(id, "1234abcd5678");
  const paths = cloud.stemPaths(id);
  assert.equal(paths.input, "stems-in/1234abcd5678.wav");
  assert.deepEqual(Object.keys(paths.outputs), ["vocals", "drums", "bass", "other"]);
  assert.equal(paths.outputs.drums, "stems-out/1234abcd5678/drums.mp3");
  const outputs = Object.fromEntries(cloud.CLOUD_STEMS.map((stem) => [stem, { pathname: paths.outputs[stem], token: `vercel_blob_client_store123_${stem}` }])) as never;
  const body = cloud.stemsJobBody(`${HOST}/${paths.input}`, outputs);
  assert.equal(body.input.task, "stems");
  assert.equal(body.input.audio_url, `${HOST}/${paths.input}`);
  assert.equal(body.input.model, "htdemucs");
  assert.equal(body.input.bitrate, 192);
  assert.equal(Object.keys(body.input.outputs).length, 4);
  assert.deepEqual(body.policy, { executionTimeout: 600000, ttl: 1800000 });
});

const goodOutput = (id: string, extra: Record<string, unknown> = {}) => ({
  stems: Object.fromEntries(cloud.CLOUD_STEMS.map((stem) => [stem, { url: `${HOST}/stems-out/${id}/${stem}.mp3`, bytes: 1000, peak: stem === "vocals" ? 0 : 0.6 }])),
  seconds: 182.4,
  model: "htdemucs",
  ...extra,
});

test("the worker's output becomes four stem links, each checked", () => {
  const read = cloud.readStemsOutput(goodOutput("abc"), "store123", cloud.stemPaths("abc").outputs);
  assert.ok(read.ok);
  if (read.ok) {
    assert.deepEqual(read.stems.map((stem) => stem.name), ["vocals", "drums", "bass", "other"]);
    assert.equal(read.stems[0].peak, 0);
    assert.equal(read.seconds, 182.4);
  }
  const foreign = goodOutput("abc");
  (foreign.stems as Record<string, { url: string }>).bass.url = "https://evil.example/bass.mp3";
  assert.ok(!cloud.readStemsOutput(foreign, "store123").ok);
  // Right store, wrong file: refused when the expected paths are known.
  assert.ok(!cloud.readStemsOutput(goodOutput("someone-else"), "store123", cloud.stemPaths("abc").outputs).ok);
  const missing = goodOutput("abc");
  delete (missing.stems as Record<string, unknown>).other;
  assert.ok(!cloud.readStemsOutput(missing, "store123").ok);
  assert.ok(!cloud.readStemsOutput(null, "store123").ok);
});

test("worker errors are explained in plain words", () => {
  const cases: [string, RegExp][] = [
    ["invalid input: audio_url must be an https link", /refused/],
    ["the audio is longer than 11 minutes", /too long/],
    ["CUDA out of memory: tried to allocate", /ran out of memory/],
    ["a stem could not be stored (HTTP 403: expired)", /storage/],
    ["something else", /couldn't be made/],
  ];
  for (const [detail, expected] of cases) {
    const read = cloud.readStemsOutput({ error: detail }, "store123");
    assert.ok(!read.ok && expected.test(read.error), detail);
  }
});

test("stem splits and produced songs have separate daily allowances", async () => {
  const store = storeLib.memoryStore();
  const limits = { perUser: 1, dailyCap: 10, maxActive: 5 };
  const song = await store.reserve("ann", "runpod", limits, storeLib.PRODUCE_FAMILY);
  assert.ok(song.ok);
  if (song.ok) await store.update(song.id, { status: "done" });
  assert.deepEqual(await store.reserve("ann", "fal", limits, storeLib.PRODUCE_FAMILY), { ok: false, reason: "user" });
  // The song doesn't use up the stem split, nor the other way round.
  assert.ok((await store.reserve("ann", storeLib.STEMS_PROVIDER, limits)).ok);
  assert.deepEqual(storeLib.stemsLimits({}), { perUser: 10, dailyCap: 200, maxActive: 3 });
});

// ------------------------------------------------------------------------------- route

type Call = { url: string; method: string; auth: string | null; body: unknown };

test("route: upload → start → initializing → splitting → done → cleanup", async () => {
  const realFetch = globalThis.fetch;
  const calls: Call[] = [];
  let polls = 0;
  let runInput: { audio_url: string; outputs: Record<string, { pathname: string; token: string }> } | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    let body: unknown;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = String(init?.body);
    }
    calls.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization"), body });
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    if (url === "https://api.runpod.ai/v2/stems42endpoint/run") {
      runInput = (body as { input: typeof runInput }).input;
      return json({ id: "stem-job-0001", status: "IN_QUEUE" });
    }
    if (url.endsWith("/health")) return json({ workers: { initializing: 1 } });
    if (url.endsWith("/status/stem-job-0001")) {
      polls += 1;
      if (polls === 1) return json({ status: "IN_QUEUE" });
      if (polls === 2) return json({ status: "IN_PROGRESS" });
      const id = runInput!.outputs.vocals.pathname.split("/")[1];
      return json({ status: "COMPLETED", output: goodOutput(id) });
    }
    if (url.startsWith("https://vercel.com/api/blob/delete")) return json({});
    return json({ error: "unexpected" }, 404);
  }) as typeof fetch;
  try {
    const route = await import("../app/api/workspace/stems/route");
    const post = async (body: unknown) => {
      const response = await route.POST(new Request("http://localhost/api/workspace/stems", { method: "POST", body: JSON.stringify(body) }));
      return { status: response.status, data: await response.json() };
    };
    assert.deepEqual(await (await route.GET()).json(), { ok: true, available: true });
    assert.equal(calls.length, 0, "checking availability must not contact anything");

    assert.equal((await post({ mode: "upload", bytes: 500 * 1024 * 1024 })).status, 413, "oversized clips are refused before any upload");
    const upload = await post({ mode: "upload", bytes: 10_000_000 });
    assert.equal(upload.status, 200);
    assert.match(upload.data.pathname, /^stems-in\/[a-zA-Z0-9]+\.wav$/);
    assert.match(upload.data.token, /^vercel_blob_client_store123_/);
    assert.ok(!JSON.stringify(upload.data).includes("supersecretvalue"), "the storage key never reaches the browser");
    // The client token is signed for exactly that file.
    const payload = JSON.parse(Buffer.from(Buffer.from(upload.data.token.split("_").slice(4).join("_"), "base64").toString().split(".")[1], "base64").toString());
    assert.equal(payload.pathname, upload.data.pathname);
    assert.deepEqual(payload.allowedContentTypes, ["audio/wav"]);
    assert.ok(payload.validUntil > Date.now() && payload.validUntil <= Date.now() + 20 * 60 * 1000 + 1000);

    // One split at a time.
    assert.equal((await post({ mode: "upload", bytes: 1000 })).status, 429);

    assert.equal((await post({ mode: "start", ticket: upload.data.ticket, url: "https://evil.example/x.wav" })).status, 400);
    const inputUrl = `${HOST}/${upload.data.pathname}`;
    const start = await post({ mode: "start", ticket: upload.data.ticket, url: inputUrl });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    assert.equal(start.data.job, "stem-job-0001");
    const run = calls.find((call) => call.url.endsWith("/run"))!;
    assert.equal(run.auth, "Bearer rpa_test_key");
    assert.equal(runInput!.audio_url, inputUrl);
    assert.deepEqual(Object.keys(runInput!.outputs), ["vocals", "drums", "bass", "other"]);
    for (const target of Object.values(runInput!.outputs)) assert.match(target.token, /^vercel_blob_client_store123_/);
    assert.ok(!JSON.stringify(run.body).includes("supersecretvalue"), "the worker never gets the storage key");

    const states: string[] = [];
    let done: { stems?: { name: string; url: string }[] } = {};
    for (let i = 0; i < 3; i++) {
      const answer = await post({ mode: "status", job: start.data.job });
      states.push(answer.data.status);
      if (answer.data.status === "done") done = answer.data;
    }
    assert.deepEqual(states, ["initializing", "generating", "done"]);
    assert.equal(done.stems?.length, 4);

    const cleanup = await post({ mode: "cleanup", job: start.data.job });
    assert.equal(cleanup.status, 200);
    const deleted = blobRequests.find((request) => request.url.startsWith("/delete"));
    assert.ok(deleted, "the clip and stems are deleted from storage");
    const urls = (deleted!.body as { urls: string[] }).urls;
    assert.ok(urls.includes(inputUrl));
    assert.equal(urls.filter((url) => url.includes("/stems-out/")).length, 4);
    assert.equal(deleted!.auth, `Bearer ${BLOB}`);

    // Someone else can't see or clean up this split.
    assert.equal((await post({ mode: "status", job: "someone-elses-job" })).status, 404);

    // A split abandoned before it started doesn't count toward the day (limit is 3 here).
    const second = await post({ mode: "upload", bytes: 1000 });
    assert.equal(second.status, 200);
    assert.equal((await post({ mode: "cancel", ticket: second.data.ticket })).status, 200);
    assert.equal((await post({ mode: "upload", bytes: 1000 })).status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});
