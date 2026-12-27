declare module "demucs-web" {
  type Stereo = { left: Float32Array; right: Float32Array };
  export class DemucsProcessor {
    constructor(options: {
      ort: unknown;
      sessionOptions?: Record<string, unknown>;
      onProgress?: (progress: { progress: number; currentSegment: number; totalSegments: number }) => void;
      onLog?: (phase: string, message: string) => void;
      onDownloadProgress?: (loaded: number, total: number) => void;
    });
    loadModel(modelPathOrBuffer: string | ArrayBuffer): Promise<unknown>;
    separate(left: Float32Array, right: Float32Array): Promise<{ drums: Stereo; bass: Stereo; other: Stereo; vocals: Stereo }>;
  }
}
