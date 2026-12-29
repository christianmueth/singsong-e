"""Build-time check that Demucs really runs in this image, offline, with the song worker's torch.

Splits three seconds of synthetic audio on the CPU (the build has no GPU) through the same code a
job uses, and checks four MP3s come out. Fails the build otherwise.
"""

import importlib.util
import math
import os
import struct
import sys
import tempfile
import wave

spec = importlib.util.spec_from_file_location("studio", os.environ.get("STUDIO_HANDLER", "/opt/runpod/handler.py"))
studio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(studio)

import torch  # noqa: E402

print("torch", torch.__version__, "| offline cache", os.environ["HF_HUB_CACHE"])
with tempfile.TemporaryDirectory() as workdir:
    path = os.path.join(workdir, "in.wav")
    rate = 44100
    with wave.open(path, "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(rate)
        frames = bytearray()
        for i in range(rate * 3):
            t = i / rate
            # A bass note, a higher tone and a click every half second.
            value = 0.3 * math.sin(2 * math.pi * 55 * t) + 0.2 * math.sin(2 * math.pi * 660 * t) + (0.6 if i % (rate // 2) < 40 else 0)
            sample = int(max(-1, min(1, value)) * 32000)
            frames += struct.pack("<hh", sample, sample)
        out.writeframes(bytes(frames))
    seconds, files = studio.stems.separate(path, "htdemucs", 192, workdir)
    sizes = {name: os.path.getsize(mp3) for name, (mp3, _peak) in files.items()}
    print("seconds", round(seconds, 2), "| stems", sizes, "| peaks", {name: round(peak, 3) for name, (_mp3, peak) in files.items()})
    if set(sizes) != set(studio.stems.STEMS) or min(sizes.values()) < 1000 or abs(seconds - 3) > 0.1:
        sys.exit("demucs smoke test failed")
print("demucs smoke test ok")
