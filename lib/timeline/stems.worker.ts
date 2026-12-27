/**
 * Stem splitting worker: runs the open-source Demucs model (htdemucs, MIT, by Meta AI) in the browser
 * through demucs-web (MIT) and ONNX Runtime Web. Audio never leaves the user's computer.
 * The model downloads once and stays in the browser's cache.
 */
import * as ort from "onnxruntime-web";
import { DemucsProcessor } from "demucs-web";
import { MODEL_CACHE, MODEL_URL, type StemName, type WorkerIn, type WorkerOut } from "./stems-shared";

type Scope = {
  postMessage(message: WorkerOut, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerIn>) => void) | null;
  crossOriginIsolated?: boolean;
};
const scope = self as unknown as Scope;
const post = (message: WorkerOut, transfer?: Transferable[]) => scope.postMessage(message, transfer);

// ONNX Runtime's WebAssembly file is bundled with the site, so nothing loads from a third-party CDN.
ort.env.wasm.numThreads = scope.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let modelBytes: ArrayBuffer | null = null;
let processor: DemucsProcessor | null = null;
let backend: "webgpu" | "wasm" | null = null;

async function downloadModel(): Promise<ArrayBuffer> {
  if (modelBytes) return modelBytes;
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = cache ? await cache.match(MODEL_URL) : undefined;
  if (hit) {
    post({ type: "status", phase: "loading" });
    modelBytes = await hit.arrayBuffer();
    return modelBytes;
  }
  const response = await fetch(MODEL_URL);
  if (!response.ok || !response.body) throw new Error(`The stem model couldn't be downloaded (${response.status}).`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded - lastPost > 1_000_000) {
      lastPost = loaded;
      post({ type: "status", phase: "download", loaded, total });
    }
  }
  const bytes = new Uint8Array(loaded);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  chunks.length = 0;
  if (cache) {
    await cache.put(MODEL_URL, new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } })).catch(() => undefined);
  }
  modelBytes = bytes.buffer;
  return modelBytes;
}

async function hasWebGpu() {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return Boolean(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function makeProcessor(kind: "webgpu" | "wasm") {
  const next = new DemucsProcessor({
    ort,
    sessionOptions: { executionProviders: [kind], graphOptimizationLevel: "basic" },
    onProgress: ({ currentSegment, totalSegments }) => post({ type: "progress", done: currentSegment, total: totalSegments }),
  });
  post({ type: "status", phase: "preparing" });
  await next.loadModel(await downloadModel());
  processor = next;
  backend = kind;
  return next;
}

function hasBadSamples(result: Record<StemName, { left: Float32Array; right: Float32Array }>) {
  for (const stem of Object.values(result)) {
    const step = Math.max(1, Math.floor(stem.left.length / 4000));
    for (let i = 0; i < stem.left.length; i += step) {
      if (!Number.isFinite(stem.left[i]) || !Number.isFinite(stem.right[i])) return true;
    }
  }
  return false;
}

scope.onmessage = async (event) => {
  const message = event.data;
  if (message.type !== "split") return;
  try {
    let active = processor;
    if (!active) {
      let made: DemucsProcessor | null = null;
      if (await hasWebGpu()) made = await makeProcessor("webgpu").catch(() => null);
      active = made ?? (await makeProcessor("wasm"));
    }
    post({ type: "status", phase: "separating", backend: backend ?? "wasm" });
    let result = await active.separate(message.left, message.right);
    if (backend === "webgpu" && hasBadSamples(result)) {
      // Some graphics drivers produce invalid numbers; the CPU path is slower but exact.
      active = await makeProcessor("wasm");
      post({ type: "status", phase: "separating", backend: "wasm" });
      result = await active.separate(message.left, message.right);
    }
    const transfer: Transferable[] = [];
    for (const stem of Object.values(result)) transfer.push(stem.left.buffer, stem.right.buffer);
    post({ type: "done", id: message.id, stems: result, backend: backend ?? "wasm" }, transfer);
  } catch (error) {
    post({ type: "error", id: message.id, message: error instanceof Error ? error.message : String(error) });
  }
};
