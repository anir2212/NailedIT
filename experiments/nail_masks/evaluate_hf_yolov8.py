"""Evaluate mnemic/nails_seg_yolov8 on locally labeled PALM fingertip crops.

The model is run on each 256px crop at 640px input resolution. For each crop,
the highest-confidence nail instance is scored, since the crop targets one
finger. Masks are resized to 128px for comparison with prior local audits.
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
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--confidence", type=float, default=0.25)
    parser.add_argument("--imgsz", type=int, default=640)
    args = parser.parse_args()
    if len(args.labels) != len(args.crops):
        raise ValueError("Provide one crop directory for each label file")
    torch.set_num_threads(4)
    model = YOLO(str(args.model), task="segment")
    report = {"model": str(args.model), "confidence": args.confidence, "imgsz": args.imgsz,
              "selection": "highest-confidence instance in each fingertip crop", "cohorts": {}}
    for labels_path, crop_root in zip(args.labels, args.crops):
        data = json.loads(labels_path.read_text())
        cohort = {}
        for split in ("train", "validation", "test"):
            rows, latencies = [], []
            for item in data[split]:
                if item["visibility"] == "uncertain":
                    continue
                image = cv2.imread(str(crop_root / item["crop"]))
                if image is None:
                    raise FileNotFoundError(crop_root / item["crop"])
                truth256 = np.zeros(image.shape[:2], np.uint8)
                if item["polygon"]:
                    cv2.fillPoly(truth256, [np.asarray(item["polygon"], np.int32)], 1)
                truth = cv2.resize(truth256, (128, 128), interpolation=cv2.INTER_NEAREST)
                start = time.perf_counter()
                result = model.predict(image, imgsz=args.imgsz, conf=args.confidence, device="cpu",
                                       retina_masks=True, verbose=False)[0]
                latencies.append((time.perf_counter() - start) * 1000)
                mask256 = (result.masks.data[0].cpu().numpy() > 0).astype(np.uint8) if result.masks is not None else np.zeros_like(truth256)
                pred = cv2.resize(mask256, (128, 128), interpolation=cv2.INTER_NEAREST)
                metric = scores(pred, truth) if truth.any() else {"iou": None, "precision": None, "recall": None}
                rows.append({"crop": item["crop"], "view": item["view"], "visibility": item["visibility"],
                             "truth_area": int(truth.sum()), "predicted_area": int(pred.sum()),
                             "detected_instances": len(result.boxes),
                             "best_confidence": float(result.boxes.conf[0]) if len(result.boxes) else None,
                             "false_painted_pixels": int(np.count_nonzero((pred > 0) & (truth == 0))),
                             "boundary_p95_px": boundary_p95(pred, truth), **metric})
            cohort[split] = {"summary": summarize(rows), "rows": rows,
                             "latency_ms": {"median": float(np.median(latencies)), "p95": float(np.percentile(latencies, 95))}}
        report["cohorts"][labels_path.stem] = cohort
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({name: {split: value[split]["summary"] for split in ("validation", "test")}
                      for name, value in report["cohorts"].items()}, indent=2))


if __name__ == "__main__":
    main()
