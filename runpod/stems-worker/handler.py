"""RunPod Serverless worker: splits a song into vocals, drums, bass and other with Demucs.

Demucs (Meta, MIT licensed) runs on the worker's GPU. The audio comes from and goes back to the
app's own Vercel Blob storage, so nothing large passes through RunPod's queue:

Input:
    {
      "audio_url": "https://<store>.public.blob.vercel-storage.com/stems-in/<id>.wav",
      "model": "htdemucs",                       # or "htdemucs_ft" (4x slower, a little cleaner)
      "bitrate": 192,                            # MP3 kbps for the stems
      "outputs": {                               # one upload target per stem
        "vocals": {"pathname": "stems-out/<id>/vocals.mp3", "token": "vercel_blob_client_..."},
        "drums":  {...}, "bass": {...}, "other": {...}
      }
    }
    Each token is a short-lived client token the app signs for exactly that pathname; the worker
    never holds the storage's own key.

Output:
    {"stems": {"vocals": {"url": "...", "bytes": 123, "peak": 0.71}, ...}, "seconds": 182.4,
     "model": "htdemucs"}
    or {"error": "..."} when the input is refused or the split fails.

{"health_check": true} returns the worker's state without doing any work.
"""

import math
import os
import tempfile
import time
import urllib.parse
from typing import Any, Dict, Optional, Tuple

import requests

STEMS = ("vocals", "drums", "bass", "other")
MODELS = ("htdemucs", "htdemucs_ft")
# Where the audio may come from: the app's Blob storage only (no fetching arbitrary URLs).
ALLOWED_AUDIO_SUFFIX = os.environ.get("ALLOWED_AUDIO_HOST_SUFFIX", ".public.blob.vercel-storage.com")
UPLOAD_API = os.environ.get("BLOB_UPLOAD_API", "https://vercel.com/api/blob")
BLOB_API_VERSION = os.environ.get("BLOB_API_VERSION", "11")
MAX_INPUT_BYTES = int(os.environ.get("MAX_INPUT_BYTES", str(200 * 1024 * 1024)))
MAX_SECONDS = float(os.environ.get("MAX_SECONDS", "660"))

_separators: Dict[str, Any] = {}


class InputError(ValueError):
    """A request the worker refuses before doing any work."""


def validate_input(job_input: Dict[str, Any]) -> Dict[str, Any]:
    """Checks the request and returns the settings to use. Raises InputError."""
    if not isinstance(job_input, dict):
        raise InputError("input must be an object")
    url = job_input.get("audio_url")
    if not isinstance(url, str):
        raise InputError("audio_url is required")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not (parsed.hostname or "").endswith(ALLOWED_AUDIO_SUFFIX):
        raise InputError("audio_url must be an https link to the app's Blob storage")
    model = job_input.get("model", "htdemucs")
    if model not in MODELS:
        raise InputError(f"model must be one of {', '.join(MODELS)}")
    bitrate = job_input.get("bitrate", 192)
    if not isinstance(bitrate, int) or not 96 <= bitrate <= 320:
        raise InputError("bitrate must be a whole number from 96 to 320")
    outputs = job_input.get("outputs")
    if not isinstance(outputs, dict) or set(outputs) != set(STEMS):
        raise InputError(f"outputs must have exactly: {', '.join(STEMS)}")
    for name, target in outputs.items():
        if not isinstance(target, dict) or not isinstance(target.get("pathname"), str) or not isinstance(target.get("token"), str):
            raise InputError(f"outputs.{name} needs a pathname and a token")
        if not target["token"].startswith("vercel_blob_client_"):
            raise InputError(f"outputs.{name}.token must be a Blob client token")
        if not target["pathname"].endswith(".mp3") or ".." in target["pathname"] or target["pathname"].startswith("/"):
            raise InputError(f"outputs.{name}.pathname must be a relative .mp3 path")
    return {"audio_url": url, "model": model, "bitrate": bitrate, "outputs": outputs}


def download(url: str, dest: str, session: Optional[requests.Session] = None, max_bytes: int = MAX_INPUT_BYTES) -> int:
    """Streams the audio to a file, refusing anything larger than max_bytes. Returns its size."""
    http = session or requests
    size = 0
    with http.get(url, stream=True, timeout=(10, 120)) as response:
        if response.status_code != 200:
            raise RuntimeError(f"could not fetch the audio (HTTP {response.status_code})")
        declared = response.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > max_bytes:
            raise RuntimeError("the audio file is too large")
        with open(dest, "wb") as out:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    raise RuntimeError("the audio file is too large")
                out.write(chunk)
    return size


def upload(path: str, target: Dict[str, str], session: Optional[requests.Session] = None) -> str:
    """PUTs a stem to Vercel Blob with its client token (the same request @vercel/blob's put() makes)."""
    http = session or requests
    size = os.path.getsize(path)
    query = urllib.parse.urlencode({"pathname": target["pathname"]})
    headers = {
        "authorization": f"Bearer {target['token']}",
        "x-api-version": BLOB_API_VERSION,
        "x-content-type": "audio/mpeg",
        "x-add-random-suffix": "0",
        "x-content-length": str(size),
    }
    last_error = ""
    for attempt in range(3):
        with open(path, "rb") as body:
            response = http.put(f"{UPLOAD_API}/?{query}", data=body, headers=headers, timeout=(10, 180))
        if response.status_code == 200:
            url = response.json().get("url")
            if isinstance(url, str) and url.startswith("https://"):
                return url
            raise RuntimeError("the storage returned no link for a stem")
        last_error = f"HTTP {response.status_code}: {response.text[:200]}"
        # Refusals (a bad or expired token) won't change on retry.
        if 400 <= response.status_code < 500 and response.status_code != 429:
            break
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"a stem could not be stored ({last_error})")


def separator(model: str):
    """The Demucs separator for a model, loaded once per worker (the weights are in the image)."""
    if model not in _separators:
        import torch
        from demucs.api import Separator

        device = "cuda" if torch.cuda.is_available() else "cpu"
        _separators[model] = Separator(model=model, device=device, shifts=1, overlap=0.25, split=True)
    return _separators[model]


def separate(path: str, model: str, bitrate: int, workdir: str) -> Tuple[float, Dict[str, Tuple[str, float]]]:
    """Splits the file; returns its length in seconds and {stem: (mp3 path, peak level)}."""
    from demucs.audio import save_audio

    sep = separator(model)
    wav = sep._load_audio(path)  # resampled to the model's rate, stereo
    seconds = wav.shape[-1] / sep.samplerate
    if seconds > MAX_SECONDS:
        raise RuntimeError(f"the audio is longer than {int(MAX_SECONDS // 60)} minutes")
    _, stems = sep.separate_tensor(wav, sep.samplerate)
    files = {}
    for name in STEMS:
        tensor = stems[name].cpu()
        peak = float(tensor.abs().max()) if tensor.numel() else 0.0
        out = os.path.join(workdir, f"{name}.mp3")
        # "clamp", not "rescale": every stem keeps its level relative to the others.
        save_audio(tensor, out, samplerate=sep.samplerate, bitrate=bitrate, clip="clamp")
        files[name] = (out, peak if math.isfinite(peak) else 0.0)
    return seconds, files


def handler(job: Dict[str, Any]) -> Dict[str, Any]:
    job_input = job.get("input") or {}
    if job_input.get("health_check"):
        try:
            import torch

            gpu = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
        except Exception:  # pragma: no cover - torch is always present in the image
            gpu = None
        return {"status": "ready", "gpu": gpu, "models": list(MODELS)}
    try:
        settings = validate_input(job_input)
    except InputError as error:
        return {"error": f"invalid input: {error}"}
    started = time.time()
    with tempfile.TemporaryDirectory() as workdir:
        try:
            source = os.path.join(workdir, "input")
            download(settings["audio_url"], source)
            seconds, files = separate(source, settings["model"], settings["bitrate"], workdir)
            stems = {}
            for name, (path, peak) in files.items():
                stems[name] = {"url": upload(path, settings["outputs"][name]), "bytes": os.path.getsize(path), "peak": round(peak, 4)}
        except Exception as error:  # every failure goes back to the app as a message
            message = str(error) or error.__class__.__name__
            if "out of memory" in message.lower():
                message = "CUDA out of memory: " + message
            return {"error": message[:500]}
    return {"stems": stems, "seconds": round(seconds, 2), "model": settings["model"], "took": round(time.time() - started, 1)}


if __name__ == "__main__":
    import runpod

    runpod.serverless.start({"handler": handler})
