"""Compare an exported private camera sample with a trained crop model locally.

Writes images only to --out. Do not commit the output: it contains the user's
camera frame. This is a qualitative comparison without ground-truth labels.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import time
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
import torch
from PIL import Image

from full_eval import crop_at_prior, hand_facing, predicted_priors, unwarp
from train_fullframe import SIZE, letterbox
from train_mobilenet import MobileNailNet, clean_component
from train_eval import scores
from audit_recovery import gate_probability


def exported_masks(sample: dict) -> np.ndarray:
    union = np.zeros((sample["height"], sample["width"]), np.uint8)
    for entry in sample.get("baselineMasks", sample.get("masks", [])):
        flat = np.zeros(entry["width"] * entry["height"], np.uint8)
        for start, length in zip(entry["runs"][0::2], entry["runs"][1::2]):
            flat[start : start + length] = 1
        x, y = entry["x0"], entry["y0"]
        union[y : y + entry["height"], x : x + entry["width"]] |= flat.reshape(entry["height"], entry["width"])
    return union


def annotated_masks(sample: dict) -> dict[str, np.ndarray]:
    masks = {}
    for finger, label in sample.get("labels", {}).items():
        if label.get("visibility") == "uncertain":
            continue
        mask = np.zeros((sample["height"], sample["width"]), np.uint8)
        points = label.get("polygon", [])
        if label.get("visibility") != "none" and len(points) >= 3:
            cv2.fillPoly(mask, [np.asarray(points, np.int32)], 1)
        masks[finger] = mask
    return masks


def overlay(image: np.ndarray, mask: np.ndarray, colour: tuple[int, int, int]) -> np.ndarray:
    out = image.copy()
    out[mask > 0] = (out[mask > 0] * 0.5 + np.array(colour) * 0.5).astype(np.uint8)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--sample", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--hand-model", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.5)
    parser.add_argument("--cleanup", action="store_true")
    parser.add_argument("--fullframe-model", type=Path)
    parser.add_argument("--fullframe-threshold", type=float, default=0.5)
    parser.add_argument("--visibility-gate", type=Path, help="Research-only frozen visible-nail gate")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    sample = json.loads(args.sample.read_text())
    image_bytes = base64.b64decode(sample["image"].split(",", 1)[1])
    image = cv2.cvtColor(np.asarray(Image.open(io.BytesIO(image_bytes)).convert("RGB")), cv2.COLOR_RGB2BGR)
    h, w = image.shape[:2]
    baseline = exported_masks(sample)
    baseline_by_finger = {}
    for entry in sample.get("baselineMasks", sample.get("masks", [])):
        finger = entry.get("finger")
        if not finger:
            continue
        single = {"height": h, "width": w, "masks": [entry]}
        baseline_by_finger[finger] = exported_masks(single)
    model = MobileNailNet()
    model.load_state_dict(torch.load(args.model, weights_only=True, map_location="cpu"))
    model.eval()
    gate = torch.load(args.visibility_gate, map_location="cpu", weights_only=True) if args.visibility_gate else None
    torch.set_num_threads(4)
    options = mp.tasks.vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(args.hand_model)),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        num_hands=2,
    )
    predicted = np.zeros((h, w), np.uint8)
    learned_by_finger = {}
    details = []
    model_crop_ms = []
    started = time.perf_counter()
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as detector:
        detect_started = time.perf_counter()
        result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB)))
        detector_ms = (time.perf_counter() - detect_started) * 1000
        for hand_index, landmarks in enumerate(result.hand_landmarks):
            pts = np.array([[p.x * w, p.y * h] for p in landmarks], np.float64)
            category = result.handedness[hand_index][0]
            facing = hand_facing(pts, category.category_name, category.score)
            details.append({"hand": hand_index, "facing": facing})
            if facing == "palm":
                continue
            for finger, cuticle, tip, width in predicted_priors(pts):
                patch, matrix = crop_at_prior(image, cuticle, tip, width)
                rgb = cv2.cvtColor(patch, cv2.COLOR_BGR2RGB).transpose(2, 0, 1).copy()
                tensor = torch.from_numpy(rgb).float()[None] / 255
                crop_started = time.perf_counter()
                with torch.inference_mode():
                    mask = (torch.sigmoid(model(tensor))[0, 0].numpy() > args.threshold).astype(np.uint8)
                    visible_probability = gate_probability(model, gate, tensor) if gate else None
                model_crop_ms.append((time.perf_counter() - crop_started) * 1000)
                if args.cleanup:
                    mask = clean_component(mask)
                if gate and visible_probability < gate["threshold"]:
                    mask = np.zeros_like(mask)
                finger_mask = unwarp(mask, matrix, (h, w))
                predicted |= finger_mask
                learned_by_finger[finger] = finger_mask
                details[-1].setdefault("fingers", []).append(finger)
                if gate:
                    details[-1].setdefault("visibility", {})[finger] = {"probability": round(visible_probability, 5), "accepted": bool(visible_probability >= gate["threshold"])}
    processing_total_ms = (time.perf_counter() - started) * 1000
    cv2.imwrite(str(args.out / "raw.png"), image)
    cv2.imwrite(str(args.out / "baseline.png"), overlay(image, baseline, (0, 220, 0)))
    cv2.imwrite(str(args.out / "learned.png"), overlay(image, predicted, (0, 0, 220)))
    side = np.concatenate((overlay(image, baseline, (0, 220, 0)), overlay(image, predicted, (0, 0, 220))), axis=1)
    cv2.imwrite(str(args.out / "comparison.png"), side)
    report = {"image_size": [w, h], "baseline_pixels": int(baseline.sum()), "learned_pixels": int(predicted.sum()), "learned_pixels_by_finger": {finger: int(mask.sum()) for finger, mask in learned_by_finger.items()}, "hands": details, "timing_ms": {"detector": round(detector_ms, 2), "crop_model_mean": round(float(np.mean(model_crop_ms)), 2) if model_crop_ms else None, "processing_total": round(processing_total_ms, 2)}}
    ground_truth = annotated_masks(sample)
    if ground_truth:
        labelled_union = np.zeros((h, w), np.uint8)
        report["annotation"] = {}
        for finger, gt in ground_truth.items():
            labelled_union |= gt
            visibility = sample["labels"][finger]["visibility"]
            report["annotation"][finger] = {"view": sample["labels"][finger].get("view"), "visibility": visibility, "gt_pixels": int(gt.sum())}
            for key, entries in (("baseline", baseline_by_finger), ("learned", learned_by_finger)):
                pred = entries.get(finger, np.zeros_like(gt))
                report["annotation"][finger][key] = {"false_painted_pixels": int(pred.sum())} if visibility == "none" else scores(pred, gt)
        report["labelled_union_pixels"] = int(labelled_union.sum())
        report["union_scores"] = {"baseline": scores(baseline, labelled_union), "learned": scores(predicted, labelled_union)}
    if args.fullframe_model:
        full_model = MobileNailNet()
        full_model.load_state_dict(torch.load(args.fullframe_model, weights_only=True, map_location="cpu"))
        full_model.eval()
        boxed, _ = letterbox(image, np.zeros((h, w), np.uint8))
        tensor = torch.from_numpy(cv2.cvtColor(boxed, cv2.COLOR_BGR2RGB).transpose(2, 0, 1).copy()).float()[None] / 255
        with torch.inference_mode():
            prob = torch.sigmoid(full_model(tensor))[0, 0].numpy()
        scale = min(SIZE / w, SIZE / h)
        nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
        x0, y0 = (SIZE - nw) // 2, (SIZE - nh) // 2
        full_mask = cv2.resize((prob[y0 : y0 + nh, x0 : x0 + nw] > args.fullframe_threshold).astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST)
        cv2.imwrite(str(args.out / "fullframe.png"), overlay(image, full_mask, (220, 0, 0)))
        cv2.imwrite(str(args.out / "three_way.png"), np.concatenate((side, overlay(image, full_mask, (220, 0, 0))), axis=1))
        report["fullframe_pixels"] = int(full_mask.sum())
        if ground_truth:
            report["union_scores"]["fullframe"] = scores(full_mask, labelled_union)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
