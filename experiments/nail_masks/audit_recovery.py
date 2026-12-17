"""Subject-separated crop audit for a frozen mask model and visibility gate."""

from __future__ import annotations

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
import torch

from train_eval import NailCrops, load_instances, scores, split_names
from train_mobilenet import MobileNailNet, clean_component
from train_visibility import rows as labeled_rows


def boundary_p95(pred: np.ndarray, truth: np.ndarray) -> float | None:
    if not pred.any() or not truth.any():
        return None
    kernel = np.ones((3, 3), np.uint8)
    a = pred - cv2.erode(pred, kernel)
    b = truth - cv2.erode(truth, kernel)
    distance_to_a = cv2.distanceTransform(1 - a, cv2.DIST_L2, 5)
    distance_to_b = cv2.distanceTransform(1 - b, cv2.DIST_L2, 5)
    return float(np.percentile(np.concatenate((distance_to_a[b > 0], distance_to_b[a > 0])), 95))


def load_crop(item: dict, root: Path) -> tuple[torch.Tensor, np.ndarray]:
    image = cv2.imread(str(root / item["crop"]))
    if image is None:
        raise FileNotFoundError(root / item["crop"])
    rgb = cv2.cvtColor(cv2.resize(image, (128, 128), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
    tensor = torch.from_numpy(rgb.transpose(2, 0, 1).copy()).float()[None] / 255
    mask = np.zeros(image.shape[:2], np.uint8)
    if item["polygon"]:
        cv2.fillPoly(mask, [np.asarray(item["polygon"], np.int32)], 1)
    truth = cv2.resize(mask, (128, 128), interpolation=cv2.INTER_NEAREST)
    return tensor, truth


def gate_probability(model: MobileNailNet, gate: dict, x: torch.Tensor) -> float:
    z = (x - model.mean) / model.std
    for layer in list(model.encoder)[:12]:
        z = layer(z)
    pooled = z.mean((2, 3))[0]
    normalized = (pooled - gate["mean"]) / gate["std"]
    return float(torch.sigmoid((normalized * gate["weight"][0]).sum() + gate["bias"][0]))


def summarize(rows: list[dict]) -> dict:
    positive = [r for r in rows if r["truth_area"] > 0]
    empty = [r for r in rows if r["truth_area"] == 0]
    by_angle = defaultdict(list)
    for row in rows:
        by_angle[row["view"]].append(row)
    def mean(items: list[dict], key: str) -> float | None:
        values = [x[key] for x in items if x[key] is not None]
        return float(np.mean(values)) if values else None
    return {
        "positive_count": len(positive), "empty_count": len(empty),
        "positive_mean_iou": mean(positive, "iou"),
        "positive_mean_precision": mean(positive, "precision"),
        "positive_mean_recall": mean(positive, "recall"),
        "positive_mean_boundary_p95_px": mean(positive, "boundary_p95_px"),
        "positive_missed_masks": sum(r["predicted_area"] == 0 for r in positive),
        "empty_mean_false_painted_px": mean(empty, "predicted_area"),
        "empty_max_false_painted_px": max((r["predicted_area"] for r in empty), default=None),
        "by_angle": {angle: {"count": len(items), "positive_mean_iou": mean([r for r in items if r["truth_area"] > 0], "iou"), "empty_mean_false_painted_px": mean([r for r in items if r["truth_area"] == 0], "predicted_area")} for angle, items in sorted(by_angle.items())},
    }


@torch.inference_mode()
def audit_manual(model: MobileNailNet, gate: dict, items: list[tuple[dict, Path]]) -> dict:
    raw = []
    gated = []
    latencies = []
    for item, root in items:
        x, truth = load_crop(item, root)
        start = time.perf_counter()
        p = torch.sigmoid(model(x))[0, 0].numpy()
        base = clean_component((p > 0.3).astype(np.uint8))
        visible = gate_probability(model, gate, x) >= gate["threshold"]
        latencies.append((time.perf_counter() - start) * 1000)
        for output, pred in ((raw, base), (gated, base if visible else np.zeros_like(base))):
            metric = scores(pred, truth) if truth.any() else {"iou": None, "precision": None, "recall": None}
            output.append({"crop": item["crop"], "view": item["view"], "visibility": item.get("visibility", "visible" if truth.any() else "none"), "truth_area": int(truth.sum()), "predicted_area": int(pred.sum()), "false_painted_pixels": int(np.count_nonzero((pred > 0) & (truth == 0))), "boundary_p95_px": boundary_p95(pred, truth), **metric})
    return {"raw": {"summary": summarize(raw), "rows": raw}, "gated": {"summary": summarize(gated), "rows": gated}, "latency_ms": {"median": float(np.median(latencies)), "p95": float(np.percentile(latencies, 95))}}


@torch.inference_mode()
def audit_public(model: MobileNailNet, gate: dict, root: Path) -> dict:
    instances = load_instances(root)
    split = split_names(instances)
    test = [item for item in instances if item.name in split["test"]]
    dataset = NailCrops(test, augment=False)
    raw = []
    gated = []
    for item, (x, y) in zip(test, dataset):
        x = x[None]
        truth = y[0].numpy().astype(np.uint8)
        p = torch.sigmoid(model(x))[0, 0].numpy()
        pred = clean_component((p > 0.3).astype(np.uint8))
        visible = gate_probability(model, gate, x) >= gate["threshold"]
        for output, mask in ((raw, pred), (gated, pred if visible else np.zeros_like(pred))):
            metric = scores(mask, truth)
            output.append({"crop": f"{item.name}:{item.index}", "view": "unclassified", "truth_area": int(truth.sum()), "predicted_area": int(mask.sum()), "false_painted_pixels": int(np.count_nonzero((mask > 0) & (truth == 0))), "boundary_p95_px": boundary_p95(mask, truth), **metric})
    return {"note": "Original 10-image CC0 test split; annotation-derived crop locations, subject identity unknown.", "raw": summarize(raw), "gated": summarize(gated)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--gate", type=Path, required=True)
    parser.add_argument("--old-crops", type=Path, required=True)
    parser.add_argument("--new-crops", type=Path, required=True)
    parser.add_argument("--cc0", type=Path, required=True)
    parser.add_argument("--new-labels", type=Path, default=Path(__file__).with_name("recovery_manual_labels.json"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    model = MobileNailNet().eval()
    model.load_state_dict(torch.load(args.model, map_location="cpu", weights_only=True))
    gate = torch.load(args.gate, map_location="cpu", weights_only=True)
    groups = labeled_rows(Path(__file__).with_name("manual_adaptation_v2.json"), args.new_labels, args.old_crops, args.new_crops)
    result = {"model": str(args.model), "gate": str(args.gate), "manual_labels": str(args.new_labels), "mask_threshold": 0.3, "gate_threshold": gate["threshold"], "validation": audit_manual(model, gate, groups["validation"]), "test": audit_manual(model, gate, groups["test"]), "public_test": audit_public(model, gate, args.cc0)}
    (args.out / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"validation": {key: result["validation"][key]["summary"] for key in ("raw", "gated")}, "test": {key: result["test"][key]["summary"] for key in ("raw", "gated")}, "public_test": result["public_test"]}, indent=2))


if __name__ == "__main__":
    main()
