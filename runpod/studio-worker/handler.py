"""SingSong studio worker: one RunPod Serverless endpoint for "Produce it" and "Split into stems".

The image is the ACE-Step 1.5 XL ComfyUI worker (RyoheiTanaka/runpod-template-acestep15xl, MIT)
with Demucs added. Its own handler is kept unchanged as song_handler.py, and this file takes its
place as /opt/runpod/handler.py, which start.sh runs once ComfyUI is starting:

    {"task": "stems", "audio_url": ..., "outputs": ...}  -> the stems worker (runpod/stems-worker)
    {"task": "remix", "source_url": ..., "workflow": ...}  -> the clip is downloaded into ComfyUI's
        input folder, the workflow's LoadAudio node is pointed at it, and the song worker runs it
    anything else ({"workflow": ...}, {"health_check": true})  -> the song worker, as before

A split doesn't wait for ComfyUI. Both share one GPU, so before a split this asks ComfyUI to unload
its models when the card is short of memory, and retries once after running out.
"""

import importlib.util
import json
import os
import time
import urllib.parse
import urllib.request
import uuid

# Demucs' weights are baked into the image here. start.sh points HF_HOME at the (empty) workspace,
# so name the cache directly, and stay offline: a split never downloads anything. Set before
# huggingface_hub is imported (it reads these once).
os.environ["HF_HUB_CACHE"] = os.environ.get("STEMS_HF_CACHE", "/models/hf/hub")
os.environ["TORCH_HOME"] = os.environ.get("STEMS_TORCH_HOME", "/models/torch")
os.environ.setdefault("HF_HUB_OFFLINE", "1")

HERE = os.path.dirname(os.path.abspath(__file__))
STEMS_DIR = os.environ.get("STEMS_DIR", "/opt/singsong")
# What a split needs free on the GPU (htdemucs on a 10-minute song with split=True uses ~3 GB).
NEEDED_BYTES = int(os.environ.get("STEMS_FREE_GPU_BYTES", str(5 * 1024**3)))
ROOM_WAIT_S = float(os.environ.get("STEMS_ROOM_WAIT_S", "20"))


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


song = _load("song_handler", os.environ.get("SONG_HANDLER", os.path.join(HERE, "song_handler.py")))
stems = _load("stems_worker", os.path.join(STEMS_DIR, "handler.py"))


def is_stems_job(job_input):
    return isinstance(job_input, dict) and (
        job_input.get("task") == "stems" or ("audio_url" in job_input and "workflow" not in job_input)
    )


def gpu_free_bytes():
    """Free memory on the GPU, or None without one."""
    try:
        import torch

        if not torch.cuda.is_available():
            return None
        free, _total = torch.cuda.mem_get_info()
        return free
    except Exception:
        return None


def free_comfy():
    """Asks ComfyUI to unload its models (they reload on the next song). False if it isn't up."""
    request = urllib.request.Request(
        f"http://{song.COMFY_HOST}/free",
        data=json.dumps({"unload_models": True, "free_memory": True}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10):
            return True
    except Exception:
        return False


def release_gpu():
    """Hands this process's cached GPU memory back, so the next song has room."""
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def make_room():
    """Frees ComfyUI's models if the GPU is short of memory; ComfyUI does it between prompts."""
    free = gpu_free_bytes()
    if free is None or free >= NEEDED_BYTES or not free_comfy():
        return
    deadline = time.time() + ROOM_WAIT_S
    while time.time() < deadline:
        time.sleep(1)
        free = gpu_free_bytes()
        if free is None or free >= NEEDED_BYTES:
            return


def run_stems(job):
    make_room()
    result = stems.handler(job)
    if "out of memory" in str(result.get("error", "")).lower():
        release_gpu()
        free_comfy()
        time.sleep(3)
        result = stems.handler(job)
    release_gpu()
    return result


COMFY_INPUT_DIR = os.environ.get("COMFY_INPUT_DIR", "/opt/ComfyUI/input")
SOURCE_PLACEHOLDER = "__SINGSONG_SOURCE__"
MAX_REMIX_BYTES = int(os.environ.get("MAX_REMIX_BYTES", str(80 * 1024 * 1024)))


def is_remix_job(job_input):
    return isinstance(job_input, dict) and job_input.get("task") == "remix"


def remix_loaders(workflow):
    """The workflow's LoadAudio nodes waiting for the clip."""
    return [
        node
        for node in workflow.values()
        if isinstance(node, dict) and node.get("class_type") == "LoadAudio" and (node.get("inputs") or {}).get("audio") == SOURCE_PLACEHOLDER
    ]


def run_remix(job):
    """Downloads the clip (from the app's Blob storage only), runs the workflow on it, then deletes it."""
    job_input = job.get("input") or {}
    url = job_input.get("source_url")
    workflow = job_input.get("workflow")
    if not isinstance(url, str):
        return {"error": "invalid input: source_url is required"}
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not (parsed.hostname or "").endswith(stems.ALLOWED_AUDIO_SUFFIX):
        return {"error": "invalid input: source_url must be an https link to the app's Blob storage"}
    if not isinstance(workflow, dict) or not remix_loaders(workflow):
        return {"error": "invalid input: the workflow needs a LoadAudio node for the clip"}
    extension = os.path.splitext(parsed.path)[1].lower()
    name = f"singsong_{uuid.uuid4().hex}{extension if extension in ('.wav', '.mp3', '.flac') else '.wav'}"
    path = os.path.join(COMFY_INPUT_DIR, name)
    try:
        os.makedirs(COMFY_INPUT_DIR, exist_ok=True)
        stems.download(url, path, max_bytes=MAX_REMIX_BYTES)
    except Exception as error:  # noqa: BLE001 - reported to the app in plain words
        _remove(path)
        return {"error": f"could not fetch the audio: {error}"}
    for node in remix_loaders(workflow):
        node["inputs"]["audio"] = name
    try:
        return song.handler({**job, "input": {"workflow": workflow}})
    finally:
        _remove(path)


def _remove(path):
    try:
        os.remove(path)
    except OSError:
        pass


def handler(job):
    job_input = job.get("input") or {}
    if is_stems_job(job_input):
        return run_stems(job)
    if is_remix_job(job_input):
        return run_remix(job)
    result = song.handler(job)
    if isinstance(result, dict) and result.get("status") == "ready":
        result["stems"] = list(stems.MODELS)  # this worker can split too
        result["remix"] = True  # and remix
    return result


if __name__ == "__main__":
    import runpod

    runpod.serverless.start({"handler": handler})
