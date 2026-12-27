/** Shared between the stem worker and the page. */

/** htdemucs exported to ONNX by the demucs-web project (MIT); Demucs itself is MIT, by Meta AI. */
export const MODEL_URL = "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx";
export const MODEL_MB = 181;
export const MODEL_CACHE = "singsong-e-models-v1";
export const MODEL_RATE = 44100;

export type StemName = "drums" | "bass" | "other" | "vocals";
export type StereoData = { left: Float32Array; right: Float32Array };

export type WorkerIn = { type: "split"; id: number; left: Float32Array; right: Float32Array };
export type WorkerOut =
  | { type: "status"; phase: "download"; loaded: number; total: number }
  | { type: "status"; phase: "loading" | "preparing" }
  | { type: "status"; phase: "separating"; backend: "webgpu" | "wasm" }
  | { type: "progress"; done: number; total: number }
  | { type: "done"; id: number; stems: Record<StemName, StereoData>; backend: "webgpu" | "wasm" }
  | { type: "error"; id: number; message: string };
