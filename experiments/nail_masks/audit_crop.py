"""Detailed held-out crop audit for the fine-tuned model and GrabCut baseline."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch

from train_eval import crop, grabcut_mask, load_instances, prior_masks, scores, split_names, stable_jitter
from train_mobilenet import MobileNailNet, clean_component


def boundary_p95(pred: np.ndarray, gt: np.ndarray) -> float:
    kernel = np.ones((3, 3), np.uint8)
    pe = pred.astype(np.uint8) - cv2.erode(pred.astype(np.uint8), kernel)
    ge = gt.astype(np.uint8) - cv2.erode(gt.astype(np.uint8), kernel)
    if not pe.any() or not ge.any():
        return float(max(pred.shape))
    dist_to_gt = cv2.distanceTransform(1 - ge, cv2.DIST_L2, 3)
    dist_to_pred = cv2.distanceTransform(1 - pe, cv2.DIST_L2, 3)
    return float(np.percentile(np.concatenate((dist_to_gt[pe > 0], dist_to_pred[ge > 0])), 95))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threshold", type=float, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    model = MobileNailNet()
    model.load_state_dict(torch.load(args.model, weights_only=True, map_location="cpu"))
    model.eval()
    instances = load_instances(args.data)
    test_names = split_names(instances)["test"]
    rows = []
    for item in instances:
        if item.name not in test_names:
            continue
        image, gt, _ = crop(item, stable_jitter(item), 2.4)
        ellipse, _ = prior_masks(item, gt, stable_jitter(item))
        grabcut = grabcut_mask(image, ellipse)
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB).transpose(2, 0, 1).copy()
        with torch.inference_mode():
            p = torch.sigmoid(model(torch.from_numpy(rgb).float()[None] / 255))[0, 0].numpy()
        learned = clean_component((p > args.threshold).astype(np.uint8))
        rows.append({
            "name": item.name, "component": item.index,
            "gt_pixels": int(gt.sum()),
            "grabcut": {**scores(grabcut, gt), "boundary_p95_crop_px": boundary_p95(grabcut, gt)},
            "learned": {**scores(learned, gt), "boundary_p95_crop_px": boundary_p95(learned, gt)},
        })
    report = {
        "caveat": "52 annotation-located held-out nail crops at 128x128; boundary distances are crop pixels. Ground-truth and predictions are resized, and source JPEG masks contain compression artifacts.",
        "count": len(rows),
        "mean": {key: {metric: float(np.mean([r[key][metric] for r in rows])) for metric in ("iou", "precision", "recall", "boundary_p95_crop_px")} for key in ("grabcut", "learned")},
        "median": {key: {metric: float(np.median([r[key][metric] for r in rows])) for metric in ("iou", "precision", "recall", "boundary_p95_crop_px")} for key in ("grabcut", "learned")},
        "wins": int(sum(r["learned"]["iou"] > r["grabcut"]["iou"] for r in rows)),
        "worst_learned": sorted(rows, key=lambda r: r["learned"]["iou"])[:8],
        "rows": rows,
    }
    (args.out / "audit.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({key: report[key] for key in ("count", "mean", "median", "wins", "worst_learned")}, indent=2))


if __name__ == "__main__":
    main()
