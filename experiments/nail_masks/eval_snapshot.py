"""Score snapshot methods against human masks on photos with no training lookalikes.

Choose methods and thresholds on `val`; run `test` once for the final choice.
`webcam` shrinks each photo until its median nail is 36 px long, about what a
1080p laptop camera gives for a hand held up to it.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import cv2
import numpy as np

os.environ.setdefault("YOLO_CONFIG_DIR", "/private/tmp/nailedit-yolo-config")
from nail_photos import load_splits  # noqa: E402
from nail_snapshot import SnapshotSegmenter, union_probability  # noqa: E402

TILT, TURN = (-15.0, 0.0, 15.0), (0.0, 90.0, 180.0, 270.0)
METHODS = {  # zooms, close-up size, angles
    "one pass": None,
    "zoom 4.5": ((4.5,), 416, (0.0,)),
    "zooms 3-6": ((3.0, 4.5, 6.0), 416, (0.0,)),
    "zooms 3-6 tilt": ((3.0, 4.5, 6.0), 416, TILT),
    "zooms 3-6 tilt 640": ((3.0, 4.5, 6.0), 640, TILT),
    "zooms 3-6 turn": ((3.0, 4.5, 6.0), 416, TURN),
    "zooms 2-4 tilt": ((2.0, 3.0, 4.0), 416, TILT),
}
THRESHOLDS = (0.3, 0.4, 0.5, 0.6, 0.7)


def outline_gap(pred: np.ndarray, truth: np.ndarray) -> float:
    """Mean distance between the two outlines in pixels."""
    kernel = np.ones((3, 3), np.uint8)
    a, b = (m - cv2.erode(m, kernel) for m in (pred, truth))
    to_a, to_b = (cv2.distanceTransform(1 - m, cv2.DIST_L2, 5) for m in (a, b))
    return float((to_a[b > 0].mean() + to_b[a > 0].mean()) / 2)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--roboflow", type=Path, required=True)
    parser.add_argument("--cc0", type=Path, required=True)
    parser.add_argument("--models", nargs="+", required=True, help="name=path")
    parser.add_argument("--split", choices=("val", "test"), default="val")
    parser.add_argument("--methods", nargs="+", default=list(METHODS))
    parser.add_argument("--confs", nargs="+", type=float, default=[0.25])
    parser.add_argument("--sizes", nargs="+", type=int, default=[640, 1280], help="photo sizes searched for nails")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--device", default="mps")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    photos = load_splits(args.roboflow, args.cc0)[args.split][: args.limit]
    report = []
    for spec in args.models:
        model_name, path = spec.split("=", 1)
        segmenter = SnapshotSegmenter(path, args.device)
        for condition in ("original", "webcam"):
            rows = {(m, c, t): {"iou": [], "gap": [], "missed": 0, "extra": 0}
                    for m in args.methods for c in args.confs for t in THRESHOLDS}
            for item in photos:
                full = item.image()
                masks, sizes = [], []
                for polygon in item.polygons:
                    mask = np.zeros(full.shape[:2], np.uint8)
                    cv2.fillPoly(mask, [np.round(polygon).astype(np.int32)], 1)
                    masks.append(mask)
                    sizes.append(float(np.ptp(polygon, axis=0).max()))
                photo = full
                if condition == "webcam" and sizes:
                    scale = min(1.0, 36 / np.median(sizes))
                    photo = cv2.resize(full, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                everything = np.maximum.reduce(masks) if masks else np.zeros(full.shape[:2], np.uint8)
                found = segmenter.find(photo, tuple(args.sizes), min(args.confs))
                for method in args.methods:
                    setup = METHODS[method]
                    nails = found if setup is None else [
                        segmenter.refine(photo, n, setup[0], setup[1], 0.1, setup[2]) or n for n in found]
                    for conf in args.confs:
                        chosen = [r for n, r in zip(found, nails) if n.score >= conf]
                        prob = cv2.resize(union_probability(chosen, photo.shape[:2]), full.shape[1::-1],
                                          interpolation=cv2.INTER_LINEAR)
                        for threshold in THRESHOLDS:
                            pred = (prob > threshold).astype(np.uint8)
                            row = rows[method, conf, threshold]
                            count, ids = cv2.connectedComponents(pred)
                            row["extra"] += count - 1 - len(set(np.unique(ids[everything > 0])) - {0})
                            for mask, size, polygon in zip(masks, sizes, item.polygons):
                                if size < 12:
                                    continue
                                low, high = polygon.min(0), polygon.max(0)
                                pad = size * 0.35
                                x1, y1 = np.maximum(0, low - pad).astype(int)
                                x2, y2 = (high + pad).astype(int) + 1
                                window = np.s_[y1:y2, x1:x2]
                                truth = mask[window]
                                # A neighbouring nail entering this window is not an error.
                                ours = pred[window] * ((everything[window] == 0) | (truth > 0))
                                union = np.count_nonzero(ours | truth)
                                iou = np.count_nonzero(ours & truth) / union if union else 0.0
                                row["iou"].append(iou)
                                if iou < 0.1:
                                    row["missed"] += 1
                                else:
                                    row["gap"].append(100 * outline_gap(ours.astype(np.uint8), truth) / size)
            for (method, conf, threshold), row in rows.items():
                report.append({"model": model_name, "split": args.split, "condition": condition, "method": method,
                               "conf": conf, "threshold": threshold, "photos": len(photos), "nails": len(row["iou"]),
                               "iou": float(np.mean(row["iou"])), "median_iou": float(np.median(row["iou"])),
                               "gap_pct": float(np.mean(row["gap"])), "missed": row["missed"], "extra": int(row["extra"])})
            args.out.write_text(json.dumps(report, indent=1))
            for method in args.methods:
                for conf in args.confs:
                    r = max((r for r in report if (r["model"], r["condition"], r["method"], r["conf"]) ==
                             (model_name, condition, method, conf)), key=lambda r: r["iou"])
                    print(f"{model_name:6} {condition:8} {method:20} conf {conf} cut {r['threshold']} IoU {r['iou']:.4f} "
                          f"median {r['median_iou']:.4f} gap {r['gap_pct']:.2f}% missed {r['missed']} extra {r['extra']} of {r['nails']}", flush=True)


if __name__ == "__main__":
    main()
