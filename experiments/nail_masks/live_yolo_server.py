"""Local-only HTTP inference server for the HF YOLOv8 nail mask camera lab."""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import cv2
import numpy as np
import torch
from PIL import Image

os.environ.setdefault("YOLO_CONFIG_DIR", "/private/tmp/nailedit-yolo-config")
from ultralytics import YOLO  # noqa: E402

from nail_snapshot import SNAPSHOT, SnapshotSegmenter, snapshot, union_probability  # noqa: E402


class Handler(BaseHTTPRequestHandler):
    model: YOLO
    segmenter: SnapshotSegmenter
    device: str = "cpu"
    lock = threading.Lock()

    def send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        if urlparse(self.path).path != "/health":
            self.send_json(404, {"error": "Unknown endpoint"})
            return
        self.send_json(200, {"ok": True, "model": "mnemic/nails_seg_yolov8", "task": "segment", "device": self.device,
                             "snapshot": self.segmenter.name})

    def snapshot(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 40_000_000:
            raise ValueError("Photo must be 1 byte to 40 MB")
        photo = cv2.imdecode(np.frombuffer(self.rfile.read(length), dtype=np.uint8), cv2.IMREAD_COLOR)
        if photo is None or max(photo.shape[:2]) > 4096:
            raise ValueError("Could not decode photo, or it is over 4096 pixels on one side")
        start = time.perf_counter()
        with self.lock:
            nails = snapshot(self.segmenter, photo)
        prob = union_probability(nails, photo.shape[:2])
        # Soft one-pixel edge centred on the chosen cut-off.
        alpha = np.clip((prob - SNAPSHOT["threshold"]) / 0.2 + 0.5, 0, 1)
        mask = np.full((*photo.shape[:2], 4), 255, np.uint8)
        mask[..., 3] = np.round(alpha * 255)
        data = cv2.imencode(".png", mask)[1].tobytes()
        self.send_json(200, {
            "width": photo.shape[1], "height": photo.shape[0], "model": self.segmenter.name,
            "total_ms": round((time.perf_counter() - start) * 1000, 1),
            "nails": [{"box": [round(float(v), 1) for v in n.box], "score": round(n.score, 3)} for n in nails],
            "mask": "data:image/png;base64," + base64.b64encode(data).decode("ascii"),
        })

    def do_POST(self) -> None:
        url = urlparse(self.path)
        if url.path not in ("/infer", "/snapshot"):
            self.send_json(404, {"error": "Unknown endpoint"})
            return
        try:
            if url.path == "/snapshot":
                self.snapshot()
                return
            size = int(parse_qs(url.query).get("imgsz", ["416"])[0])
            confidence = float(parse_qs(url.query).get("conf", ["0.25"])[0])
            if size not in (416, 512, 640, 960, 1280) or not 0.05 <= confidence <= 0.9:
                raise ValueError("Invalid image size or confidence")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 2_000_000:
                raise ValueError("Image must be 1 byte to 2 MB")
            encoded = np.frombuffer(self.rfile.read(length), dtype=np.uint8)
            frame = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
            if frame is None or max(frame.shape[:2]) > 1280:
                raise ValueError("Could not decode image or dimensions too large")
            start = time.perf_counter()
            with self.lock:
                result = self.model.predict(frame, imgsz=size, conf=confidence,
                                            retina_masks=True, device=self.device, verbose=False)[0]
            elapsed = (time.perf_counter() - start) * 1000
            overlay = np.zeros((*frame.shape[:2], 4), dtype=np.uint8)
            if result.masks is not None:
                for tensor in result.masks.data:
                    mask = tensor.cpu().numpy() > 0
                    overlay[mask] = (255, 36, 36, 145)
            stream = io.BytesIO()
            Image.fromarray(overlay, "RGBA").save(stream, format="PNG")
            self.send_json(200, {
                "width": frame.shape[1], "height": frame.shape[0],
                "inference_ms": round(elapsed, 1),
                "device": self.device,
                "detections": len(result.boxes),
                "scores": [round(float(value), 3) for value in result.boxes.conf],
                "overlay": "data:image/png;base64," + base64.b64encode(stream.getvalue()).decode("ascii"),
            })
        except (ValueError, TypeError) as error:
            self.send_json(400, {"error": str(error)})
        except Exception as error:
            self.send_json(500, {"error": f"Inference failed: {error}"})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--snapshot-model", type=Path, help="Checkpoint for still photos; defaults to --model")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--device", choices=("auto", "mps", "cpu"), default="auto")
    args = parser.parse_args()
    if not args.model.is_file():
        parser.error(f"Model file missing: {args.model}")
    torch.set_num_threads(4)
    Handler.device = "mps" if args.device == "auto" and torch.backends.mps.is_available() else "cpu" if args.device == "auto" else args.device
    if Handler.device == "mps" and not torch.backends.mps.is_available():
        parser.error("Metal MPS is unavailable in this process")
    Handler.model = YOLO(str(args.model), task="segment")
    Handler.model.predict(np.zeros((256, 256, 3), np.uint8), imgsz=1280, conf=0.25,
                          retina_masks=True, device=Handler.device, verbose=False)
    still = args.snapshot_model if args.snapshot_model and args.snapshot_model.is_file() else args.model
    Handler.segmenter = SnapshotSegmenter(str(still), Handler.device)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Nail YOLO inference ready on {Handler.device} at http://127.0.0.1:{args.port}/health", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
