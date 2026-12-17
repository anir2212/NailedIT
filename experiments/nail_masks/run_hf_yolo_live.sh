#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PROJECT_ROOT"

MODEL="prototype-results/hf-nails-yolov8.pt"
VENV="prototype-results/hf-yolo-venv"
EXPECTED_SHA256="99b7d1c6ceb4bde32d80fe7ae8c8eb809c27d99b55cf9db54b6692afe68f4070"

if [[ ! -f "$MODEL" ]]; then
  mkdir -p prototype-results
  curl -fL --output "$MODEL" 'https://huggingface.co/mnemic/nails_seg_yolov8/resolve/main/nails_seg_s_yolov8_v1.pt'
fi
MODEL_PATH="$MODEL" EXPECTED_HASH="$EXPECTED_SHA256" python3 - <<'PY'
import hashlib, os
actual = hashlib.sha256(open(os.environ["MODEL_PATH"], "rb").read()).hexdigest()
if actual != os.environ["EXPECTED_HASH"]:
    raise SystemExit("Model SHA-256 differs from the verified Hugging Face checkpoint")
PY

SERVER_PID=""
STILL_PID=""
VITE_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  if [[ -n "$STILL_PID" ]]; then kill "$STILL_PID" 2>/dev/null || true; fi
  if [[ -n "$VITE_PID" ]]; then kill "$VITE_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT INT TERM

online() { curl -fsS "http://127.0.0.1:$1/health" >/dev/null 2>&1; }
if ! online 8766 || ! online 8767; then
  if [[ ! -x "$VENV/bin/python" ]]; then
    python3 -m venv --system-site-packages "$VENV"
  fi
  if ! "$VENV/bin/python" -c 'import ultralytics, cv2, torch' >/dev/null 2>&1; then
    "$VENV/bin/python" -m pip install 'ultralytics==8.4.239'
  fi
fi
if ! online 8766; then
  "$VENV/bin/python" experiments/nail_masks/live_yolo_server.py --model "$MODEL" &
  SERVER_PID=$!
fi
if ! online 8767; then  # still photos; uses the fine-tuned checkpoint once it exists
  "$VENV/bin/python" experiments/nail_masks/live_yolo_server.py --model "$MODEL" --port 8767 \
    --snapshot-model prototype-results/nail-finetuned.pt &
  STILL_PID=$!
fi
if ! curl -fsS http://127.0.0.1:8080/lab/yolo-nail-live.html >/dev/null 2>&1; then
  npm run dev -- --host 127.0.0.1 --port 8080 --strictPort &
  VITE_PID=$!
fi

echo 'Snapshot: http://127.0.0.1:8080/lab/yolo-nail-snapshot.html'
echo 'Live:     http://127.0.0.1:8080/lab/yolo-nail-live.html'
if [[ -n "$SERVER_PID" || -n "$STILL_PID" || -n "$VITE_PID" ]]; then
  echo 'Press Ctrl+C to stop servers started by this script.'
  wait
fi
