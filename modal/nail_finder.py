"""Nail finder on Modal: the same model and code as experiments/nail_masks/live_yolo_server.py.

Deploy:  modal deploy modal/nail_finder.py
The model file is downloaded at image build time and checked against the SHA-256 of the
verified checkpoint, so Modal runs exactly the file the local server runs.
Package versions are pinned to the ones the local server uses, so outputs match.
"""
import base64
import os
import time

import modal

MODEL_URL = "https://huggingface.co/mnemic/nails_seg_yolov8/resolve/main/nails_seg_s_yolov8_v1.pt"
MODEL_SHA256 = "99b7d1c6ceb4bde32d80fe7ae8c8eb809c27d99b55cf9db54b6692afe68f4070"
MODEL_PATH = "/models/hf-nails-yolov8.pt"
# Pages origin plus local development; browsers from other sites are refused.
ORIGINS = ["https://anir2212.github.io", "http://localhost:8080", "http://127.0.0.1:8080"]
DAILY_LIMIT = int(os.environ.get("NAIL_DAILY_LIMIT", "200"))

image = (
    modal.Image.debian_slim(python_version="3.13")
    .apt_install("libgl1", "libglib2.0-0", "curl")
    .pip_install("torch==2.11.0", "numpy==2.4.3", "ultralytics==8.4.239", "pillow==12.1.1",
                 "opencv-python-headless==5.1.0.95", "fastapi[standard]")
    .run_commands(
        f"mkdir -p /models && curl -fL -o {MODEL_PATH} '{MODEL_URL}'",
        f"echo '{MODEL_SHA256}  {MODEL_PATH}' | sha256sum -c -",
    )
    .env({"YOLO_CONFIG_DIR": "/tmp/yolo-config"})
    .add_local_file("experiments/nail_masks/nail_snapshot.py", "/root/nail_snapshot.py")
)
app = modal.App("nailedit-nail-finder", image=image)
usage = modal.Dict.from_name("nailedit-usage", create_if_missing=True)


@app.cls(cpu=4, memory=4096, scaledown_window=60, max_containers=1, timeout=300)
@modal.concurrent(max_inputs=4)
class NailFinder:
    @modal.enter()
    def load(self):
        import threading

        import numpy as np
        import torch
        from nail_snapshot import SnapshotSegmenter
        from ultralytics import YOLO

        torch.set_num_threads(4)
        YOLO(MODEL_PATH, task="segment").predict(np.zeros((256, 256, 3), np.uint8), imgsz=1280, conf=0.25,
                                                  retina_masks=True, device="cpu", verbose=False)
        self.segmenter = SnapshotSegmenter(MODEL_PATH, "cpu")
        self.lock = threading.Lock()

    @modal.asgi_app()
    def web(self):
        import cv2
        import numpy as np
        from fastapi import FastAPI, Request
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import JSONResponse
        from nail_snapshot import SNAPSHOT, snapshot, union_probability

        api = FastAPI()
        api.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["*"])

        @api.get("/health")
        def health():
            return {"ok": True, "model": "mnemic/nails_seg_yolov8", "task": "segment", "device": "cpu",
                    "snapshot": self.segmenter.name}

        @api.post("/snapshot")
        async def snap(request: Request):
            body = await request.body()
            if not 0 < len(body) <= 40_000_000:
                return JSONResponse({"error": "Photo must be 1 byte to 40 MB"}, 400)
            photo = cv2.imdecode(np.frombuffer(body, dtype=np.uint8), cv2.IMREAD_COLOR)
            if photo is None or max(photo.shape[:2]) > 4096:
                return JSONResponse({"error": "Could not decode photo, or it is over 4096 pixels on one side"}, 400)
            day = time.strftime("%Y-%m-%d", time.gmtime())
            count = usage.get(day, 0)
            if count >= DAILY_LIMIT:
                return JSONResponse({"error": "The free nail finder has reached today's limit. Try again tomorrow."}, 429)
            usage[day] = count + 1
            start = time.perf_counter()
            with self.lock:
                nails = snapshot(self.segmenter, photo)
            prob = union_probability(nails, photo.shape[:2])
            alpha = np.clip((prob - SNAPSHOT["threshold"]) / 0.2 + 0.5, 0, 1)
            mask = np.full((*photo.shape[:2], 4), 255, np.uint8)
            mask[..., 3] = np.round(alpha * 255)
            data = cv2.imencode(".png", mask)[1].tobytes()
            return JSONResponse({
                "width": photo.shape[1], "height": photo.shape[0], "model": self.segmenter.name,
                "total_ms": round((time.perf_counter() - start) * 1000, 1),
                "nails": [{"box": [round(float(v), 1) for v in n.box], "score": round(n.score, 3)} for n in nails],
                "mask": "data:image/png;base64," + base64.b64encode(data).decode("ascii"),
            })

        return api
