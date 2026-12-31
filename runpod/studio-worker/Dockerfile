# SingSong studio worker: the ACE-Step 1.5 XL ComfyUI worker ("Produce it") plus Demucs ("Split
# into stems") in one image, for one RunPod Serverless endpoint. Build context: runpod/.
#
# The song worker is used exactly as released (v0.4.7, CUDA 12.8, pinned by digest): its start.sh,
# ComfyUI and model downloads are untouched. Its handler is renamed song_handler.py and wrapped.
ARG SONG_IMAGE=ghcr.io/ryoheitanaka/runpod-template-acestep15xl:v0.4.7-cuda12.8@sha256:890afb623008a0cc088a3dba4a3c2f8b0adfb99acb28c4f38504a92506fc6ca4
FROM ${SONG_IMAGE}

LABEL org.opencontainers.image.source="https://github.com/christianmueth/singsong-e"
ENV PIP_BREAK_SYSTEM_PACKAGES=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Demucs goes into the same Python as ComfyUI, held to every version already installed, so torch,
# numpy and the rest stay exactly what the song worker shipped with (the install fails otherwise).
RUN python -m pip freeze | grep -E '^[A-Za-z0-9_.-]+==' > /tmp/installed.txt \
  && python -m pip install -c /tmp/installed.txt "demucs==4.1.0" requests \
  && rm /tmp/installed.txt \
  && python -c "import torch, demucs.api, lameenc, sphn; print('torch', torch.__version__)"

# The weights live in the image (about 400 MB), so a cold start downloads nothing for a split.
RUN HF_HUB_CACHE=/models/hf/hub TORCH_HOME=/models/torch \
    python -c "from demucs.pretrained import get_model; [get_model(m) for m in ('htdemucs', 'htdemucs_ft')]" \
  && du -sh /models

COPY stems-worker/handler.py stems-worker/test_handler.py /opt/singsong/
COPY studio-worker/test_studio.py studio-worker/smoke_demucs.py /opt/singsong/
# Remix puts the clip in ComfyUI's input folder: the build stops if ComfyUI isn't where the handler expects.
RUN test -d /opt/ComfyUI && mkdir -p /opt/ComfyUI/input
RUN mv /opt/runpod/handler.py /opt/runpod/song_handler.py
COPY studio-worker/handler.py /opt/runpod/handler.py

# The build fails if a test fails or Demucs can't split offline, so a broken worker is never
# published. PYTHONPATH matches how start.sh runs the handler (the runpod SDK lives apart).
WORKDIR /opt/singsong
RUN PYTHONPATH=/opt/runpod/pylibs STUDIO_HANDLER=/opt/runpod/handler.py python -m unittest -v test_handler test_studio \
  && PYTHONPATH=/opt/runpod/pylibs STUDIO_HANDLER=/opt/runpod/handler.py python smoke_demucs.py

WORKDIR /workspace
CMD ["/opt/runpod/start.sh"]
