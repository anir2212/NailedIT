"""Score full-frame YOLO nail predictions against PALM crop polygons.

Each source photo is inferred once. The union of its detected nail masks is
mapped into each labeled 256px fingertip crop using crops.json, then scored
at 128px to match the prior MobileNet audits. No ground-truth location is
given to YOLO at inference time.
"""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import cv2
import numpy as np
import torch

os.environ.setdefault("YOLO_CONFIG_DIR", "/private/tmp/nailedit-yolo-config")
from ultralytics import YOLO  # noqa: E402

from audit_recovery import boundary_p95, summarize
from train_eval import scores


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--labels", type=Path, nargs="+", required=True)
    parser.add_argument("--crops", type=Path, nargs="+", required=True)
    parser.add_argument("--images", type=Path, nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--confidence", type=float, default=0.25)
    parser.add_argument("--imgsz", type=int, default=1280)
    args = parser.parse_args()
    if not len(args.labels) == len(args.crops) == len(args.images):
        raise ValueError("Provide one crop and source-image directory per label file")
    torch.set_num_threads(4)
    model = YOLO(str(args.model), task="segment")
    report = {"model": str(args.model), "confidence": args.confidence, "imgsz": args.imgsz,
              "selection": "union of all nail instances detected in each original PALM source photo", "cohorts": {}}
    for labels_path, crop_root, image_root in zip(args.labels, args.crops, args.images):
        data = json.loads(labels_path.read_text())
        records = {record["crop"]: record for record in json.loads((crop_root / "crops.json").read_text())}
        cohort = {}
        for split in ("validation", "test"):
            rows, latencies = [], []
            by_source: dict[str, tuple[np.ndarray, int]] = {}
            for item in data[split]:
                if item["visibility"] == "uncertain":
                    continue
                record = records[item["crop"]]
                source_name = record["source"]
                if source_name not in by_source:
                    image = cv2.imread(str(image_root / source_name))
                    if image is None:
                        raise FileNotFoundError(image_root / source_name)
                    start = time.perf_counter()
                    result = model.predict(image, imgsz=args.imgsz, conf=args.confidence,
                                           retina_masks=True, device="cpu", verbose=False)[0]
                    latencies.append((time.perf_counter() - start) * 1000)
                    mask = np.zeros(image.shape[:2], np.uint8)
                    if result.masks is not None:
                        for tensor in result.masks.data:
                            mask |= (tensor.cpu().numpy() > 0).astype(np.uint8)
                    by_source[source_name] = mask, len(result.boxes)
                source_mask, detected = by_source[source_name]
                cx, cy = record["center"]
                side, size = record["side"], record["size"]
                matrix = np.array([[side / size, 0, cx - side / 2],
                                   [0, side / size, cy - side / 2]], np.float32)
                pred256 = cv2.warpAffine(source_mask, matrix, (size, size),
                                         flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP)
                truth256 = np.zeros((size, size), np.uint8)
                if item["polygon"]:
                    cv2.fillPoly(truth256, [np.asarray(item["polygon"], np.int32)], 1)
                pred = cv2.resize(pred256, (128, 128), interpolation=cv2.INTER_NEAREST)
                truth = cv2.resize(truth256, (128, 128), interpolation=cv2.INTER_NEAREST)
                metric = scores(pred, truth) if truth.any() else {"iou": None, "precision": None, "recall": None}
                rows.append({"crop": item["crop"], "source": source_name, "view": item["view"],
                             "visibility": item["visibility"], "source_detections": detected,
                             "truth_area": int(truth.sum()), "predicted_area": int(pred.sum()),
                             "false_painted_pixels": int(np.count_nonzero((pred > 0) & (truth == 0))),
                             "boundary_p95_px": boundary_p95(pred, truth), **metric})
            cohort[split] = {"summary": summarize(rows), "rows": rows, "source_count": len(by_source),
                             "source_latency_ms": {"median": float(np.median(latencies)), "p95": float(np.percentile(latencies, 95))}}
        report["cohorts"][labels_path.stem] = cohort
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({name: {split: value[split]["summary"] for split in ("validation", "test")}
                      for name, value in report["cohorts"].items()}, indent=2))


if __name__ == "__main__":
    main()
