"""Audit the frozen crop model against hand-traced PALM fingertip masks.

This is an external, tiny diagnostic set. Do not tune thresholds or train on
these examples and then report their scores as held-out performance.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch

from train_eval import scores
from train_mobilenet import MobileNailNet, clean_component


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--crops", type=Path, required=True)
    parser.add_argument("--labels", type=Path, default=Path(__file__).with_name("manual_examples_v1.json"))
    parser.add_argument("--split", choices=("examples", "train", "test"), default="examples")
    parser.add_argument("--model", type=Path, default=Path(__file__).parent / "results" / "mobilenet_nail.pt")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.3)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    model = MobileNailNet().eval()
    model.load_state_dict(torch.load(args.model, map_location="cpu", weights_only=True))
    labels = json.loads(args.labels.read_text())[args.split]
    rows = []
    panels = []
    with torch.inference_mode():
        for label in labels:
            image = cv2.imread(str(args.crops / label["crop"]))
            if image is None:
                raise FileNotFoundError(label["crop"])
            ground_truth = np.zeros(image.shape[:2], np.uint8)
            if label["polygon"]:
                cv2.fillPoly(ground_truth, [np.asarray(label["polygon"], np.int32)], 1)
            resized = cv2.resize(image, (128, 128), interpolation=cv2.INTER_AREA)
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).transpose(2, 0, 1).copy()
            tensor = torch.from_numpy(rgb).float()[None] / 255
            probability = torch.sigmoid(model(tensor))[0, 0].numpy()
            predicted = clean_component((probability > args.threshold).astype(np.uint8))
            target = cv2.resize(ground_truth, (128, 128), interpolation=cv2.INTER_NEAREST)
            metric = scores(predicted, target) if target.any() else {"iou": None, "precision": None, "recall": None}
            rows.append({"crop": label["crop"], "view": label["view"], **metric, "predicted_area": int(predicted.sum()), "manual_area": int(target.sum())})
            pred_big = cv2.resize(predicted, (256, 256), interpolation=cv2.INTER_NEAREST)
            overlay = image.copy()
            overlay[pred_big > 0] = (0.6 * overlay[pred_big > 0] + 0.4 * np.array([0, 0, 255])).astype(np.uint8)
            contours, _ = cv2.findContours(ground_truth, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(overlay, contours, -1, (0, 255, 255), 2)
            caption = f"IoU {metric['iou']:.3f}" if metric["iou"] is not None else f"false paint {predicted.sum()} px"
            cv2.putText(overlay, caption, (7, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2, cv2.LINE_AA)
            panels.append(np.concatenate((image, overlay), axis=1))
    positives = [row for row in rows if row["manual_area"] > 0]
    negatives = [row for row in rows if row["manual_area"] == 0]
    result = {"note": "Tiny manually traced PALM crop audit; synchronized views are correlated. Descriptive only.", "threshold": args.threshold, "cleanup": True, "positive_mean_iou": float(np.mean([row["iou"] for row in positives])) if positives else None, "negative_mean_false_paint_pixels": float(np.mean([row["predicted_area"] for row in negatives])) if negatives else None, "rows": rows}
    (args.out / "metrics.json").write_text(json.dumps(result, indent=2))
    cv2.imwrite(str(args.out / "comparison.png"), np.concatenate(panels, axis=0))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
