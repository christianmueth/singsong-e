# SingSong stems worker (RunPod Serverless)

Splits a clip into vocals, drums, bass and other with Demucs (MIT licence) on a cloud GPU, so
"Split into stems" doesn't need the visitor's graphics card.

How a split works:

1. The browser uploads the clip as a WAV straight to Vercel Blob, using a one-file upload token from `/api/workspace/stems`.
2. The server starts a RunPod job with the clip's link and one upload token per stem. The storage key never leaves the server.
3. The worker downloads the clip, separates it, and uploads four MP3s with those tokens.
4. The browser fetches the stems, and the server deletes the clip and the stems from Blob.

## Build

GitHub Actions builds this folder on every push that changes it
(`.github/workflows/publish-stems-worker-ghcr.yml`) and publishes
`ghcr.io/<owner>/singsong-stems-worker:latest`. The image's unit tests run during the build.
The model weights (htdemucs and htdemucs_ft) are baked into the image, so a cold start downloads nothing.

## Deploy

1. Make the GHCR package `singsong-stems-worker` public, or add registry credentials in RunPod.
2. RunPod → Serverless → New Endpoint → Docker image `ghcr.io/<owner>/singsong-stems-worker:latest`.
   - GPU: 16 or 24 GB.
   - Active workers 0, max workers 1.
   - Execution timeout at least 600 s.
3. In Vercel, set `RUNPOD_STEMS_ENDPOINT_ID` to the endpoint's id. `RUNPOD_API_KEY` is the same key the song endpoint uses, and `BLOB_READ_WRITE_TOKEN` must be set. Then redeploy.

Until `RUNPOD_STEMS_ENDPOINT_ID` is set, the studio keeps using the in-browser splitter.

Limits are optional settings: `STEMS_PER_DAY` (10 per user), `STEMS_DAILY_CAP` (200 in all) and `STEMS_MAX_ACTIVE` (3 at once).

## Input

```json
{ "audio_url": "https://<store>.public.blob.vercel-storage.com/stems-in/<id>.wav",
  "model": "htdemucs", "bitrate": 192,
  "outputs": { "vocals": { "pathname": "stems-out/<id>/vocals.mp3", "token": "vercel_blob_client_…" }, "drums": {…}, "bass": {…}, "other": {…} } }
```

Output: `{ "stems": { "vocals": { "url", "bytes", "peak" }, … }, "seconds", "model" }`, or `{ "error" }`.
