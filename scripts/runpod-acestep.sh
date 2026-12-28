#!/usr/bin/env bash
# Installs (first time) and starts the ACE-Step 1.5 music API on a RunPod GPU pod, for SingSong-E's
# "Produce it". Everything lives in /workspace (the pod's volume), so after the first run a stopped
# pod starts again in a minute or two without downloading anything.
#
# Run it in the pod's web terminal after each start:
#   curl -fsSL https://raw.githubusercontent.com/christianmueth/singsong-e/main/scripts/runpod-acestep.sh | bash
#
# The pod must have an environment variable ACESTEP_API_KEY (a long random password); the same value
# goes in Vercel as ACESTEP_API_KEY. Without it the API would be open to anyone with the pod's URL,
# so the script refuses to start.
set -euo pipefail

if [ -z "${ACESTEP_API_KEY:-}" ]; then
  echo "ACESTEP_API_KEY is not set on this pod. Add it under Edit Pod > Environment Variables, then run this again." >&2
  exit 1
fi

ROOT=/workspace
APP="$ROOT/ACE-Step-1.5"
LOG="$ROOT/acestep.log"
export HF_HOME="$ROOT/hf-cache"
export UV_CACHE_DIR="$ROOT/uv-cache"
export PATH="$HOME/.local/bin:$PATH"

if ! command -v uv >/dev/null 2>&1; then
  echo "Installing uv..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

if [ ! -d "$APP/.git" ]; then
  echo "Downloading ACE-Step 1.5..."
  git clone --depth 1 https://github.com/ace-step/ACE-Step-1.5.git "$APP"
fi

cd "$APP"
echo "Installing its Python packages (first time takes a few minutes)..."
uv sync

# Stop a server left over from an earlier run in this session.
pkill -f "acestep-api" 2>/dev/null || true
pkill -f "acestep.api_server" 2>/dev/null || true
sleep 1

export ACESTEP_API_HOST=0.0.0.0
export ACESTEP_API_PORT=8001
# The light "turbo" model; the language model that plans each song is picked to fit the GPU.
export ACESTEP_CONFIG_PATH="${ACESTEP_CONFIG_PATH:-acestep-v15-turbo}"

echo "Starting the API on port 8001 (log: $LOG). The first start downloads about 10 GB of models."
nohup uv run acestep-api > "$LOG" 2>&1 &

for i in $(seq 1 120); do
  if curl -fs "http://127.0.0.1:8001/health" >/dev/null 2>&1; then
    echo "Ready. Use https://${RUNPOD_POD_ID:-<pod id>}-8001.proxy.runpod.net as ACESTEP_API_URL in Vercel."
    exit 0
  fi
  sleep 10
done
echo "Not answering after 20 minutes. Look at the end of the log: tail -n 50 $LOG" >&2
exit 1
