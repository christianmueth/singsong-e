# Stem splitting worker for RunPod Serverless: Demucs 4.1 (MIT) on the GPU.
# torch 2.1.2 + CUDA 11.8 covers RTX 30xx/40xx, A4000/A5000/A6000, L4 and newer data-centre cards.
FROM pytorch/pytorch:2.1.2-cuda11.8-cudnn8-runtime

ENV PYTHONUNBUFFERED=1 \
    TORCH_HOME=/models/torch \
    HF_HOME=/models/hf

# ffmpeg reads any audio format the app might send (sphn handles WAV itself).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Bake the model weights into the image, so a cold start doesn't download them.
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs'); get_model('htdemucs_ft')"

COPY handler.py test_handler.py /app/
# The build fails if a test fails, so a broken worker is never published.
RUN python -m unittest -v test_handler

CMD ["python", "-u", "handler.py"]
