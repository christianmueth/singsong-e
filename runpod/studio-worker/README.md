# SingSong studio worker (one RunPod endpoint for songs and stems)

This image is the ACE-Step 1.5 XL ComfyUI worker
([RyoheiTanaka/runpod-template-acestep15xl](https://github.com/RyoheiTanaka/runpod-template-acestep15xl)
v0.4.7, MIT) with Demucs added, so "Produce it" and "Split into stems" share one endpoint.

- The song side is the released image, pinned by digest. Its start script, ComfyUI and model downloads are unchanged.
- `handler.py` wraps the original handler (kept as `song_handler.py`):
  - jobs with `"task": "stems"` go to the stems worker (`../stems-worker/handler.py`)
  - jobs with `"task": "remix"` bring a `source_url` (the app's Blob storage only) and a workflow: the clip is downloaded into ComfyUI's input folder, the workflow's `LoadAudio` node is pointed at it, the song handler runs it, and the clip is deleted afterwards
  - everything else goes to the song handler, exactly as before
- Splits don't wait for ComfyUI. If the GPU is short of memory, the wrapper asks ComfyUI to unload its models first, and it retries once if a split runs out of memory.
- The Demucs weights are inside the image, and a split never downloads anything.
- The build runs the unit tests and a real offline Demucs split, so a broken image is never published.

GitHub Actions publishes `ghcr.io/<owner>/singsong-studio-worker:latest`
(`.github/workflows/publish-studio-worker-ghcr.yml`).

## Switching the existing song endpoint to it

1. Make the GHCR package `singsong-studio-worker` public.
2. In RunPod, edit the song endpoint and set its container image to
   `ghcr.io/<owner>/singsong-studio-worker:latest`. Keep the rest:
   - 24 GB GPU or larger
   - container disk 60 GB (the song models still download on first boot)
   - `ACESTEP_XL_VARIANT=xl_turbo`
   - active workers 0

   If the endpoint came from the RunPod Hub and its image can't be changed, create a new endpoint from this image with those settings, and put its ID in `RUNPOD_ENDPOINT_ID`.
3. In Vercel, add `RUNPOD_STEMS_SHARED=1`. `BLOB_READ_WRITE_TOKEN` must be set. Then redeploy. This also turns on Remix in the studio.

## Trade-offs

- A split on a cold worker waits for the song models to download, like the first "Produce it" does.
- With max workers 1, a split waits behind a song that is already running, and the other way round.
