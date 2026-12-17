"""Evaluate the trained crop segmenter after MediaPipe's real hand priors.

Uses the same 640 px camera width and the geometry constants from
src/features/vision/nailGeometry.ts. The Python GrabCut seed is an approximation
of src/features/nailpaint/segment.ts; the ellipse and learned-model results use
the same predicted priors. The held-out file list comes from train_eval.py.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
import torch

from train_eval import SIZE, SmallUNet, grabcut_mask, load_instances, scores, split_names


JOINTS = [("Thumb", 2, 2, 3, 4), ("Index", 5, 6, 7, 8), ("Middle", 9, 10, 11, 12), ("Ring", 13, 14, 15, 16), ("Pinky", 17, 18, 19, 20)]
WIDTH_FACTORS = {"Thumb": 1.18, "Index": 0.98, "Middle": 1.0, "Ring": 0.93, "Pinky": 0.8}
MAX_SEG_WIDTH = {"Thumb": 0.85, "Index": 0.74, "Middle": 0.74, "Ring": 0.74, "Pinky": 0.78}


def hand_facing(pts: np.ndarray, label: str, confidence: float) -> str:
    if label.lower() not in ("left", "right") or confidence < 0.5:
        return "unknown"
    k = pts[17] - pts[5]
    f = np.zeros(2, np.float64)
    for mcp in (5, 9, 13, 17):
        d = pts[mcp + 1] - pts[mcp]
        f += d / max(np.linalg.norm(d), 1e-6)
    sin = np.linalg.det(np.stack((f, k))) / max(np.linalg.norm(f) * np.linalg.norm(k), 1e-6)
    if abs(sin) < 0.12:
        return "unknown"
    return "back" if np.sign(sin) == (1 if label.lower() == "right" else -1) else "palm"


def predicted_priors(pts: np.ndarray):
    spacing = np.mean([np.linalg.norm(pts[a] - pts[b]) for a, b in ((5, 9), (9, 13), (13, 17))])
    for finger, _, pip, dip, tip in JOINTS:
        direction = pts[tip] - pts[dip]
        distal = np.linalg.norm(direction)
        if distal < 1:
            continue
        u = direction / distal
        middle = np.linalg.norm(pts[pip] - pts[dip])
        if finger == "Thumb":
            start, end = 0.3, 1.08
        else:
            t = np.clip((distal / max(1e-6, middle) - 0.6) / 0.25, 0, 1)
            start, end = 0.12 + 0.33 * t, 1.08 + 0.02 * t
        base = distal * (end - start)
        seg_width = distal * (0.66 if finger == "Thumb" else 0.62)
        spacing_width = spacing * WIDTH_FACTORS[finger] * 0.74
        width = max(1, np.clip(0.5 * (seg_width + spacing_width), distal * 0.48, distal * MAX_SEG_WIDTH[finger]))
        cuticle = pts[dip] + u * distal * start - u * base * 0.05
        free_edge = pts[dip] + u * distal * start + u * base * 1.3
        yield finger, cuticle, free_edge, width


def ellipse_mask(h: int, w: int, cuticle, tip, width):
    u = (tip - cuticle) / max(1e-6, np.linalg.norm(tip - cuticle))
    n = np.array([-u[1], u[0]])
    length = np.linalg.norm(tip - cuticle)
    centre = (tip + cuticle) / 2
    # Local drawing avoids an OpenCV ellipse angle convention mismatch.
    r = max(width, length) * 0.8
    x0, y0 = max(0, int(centre[0] - r)), max(0, int(centre[1] - r))
    x1, y1 = min(w, int(centre[0] + r + 1)), min(h, int(centre[1] + r + 1))
    out = np.zeros((h, w), np.uint8)
    if x1 <= x0 or y1 <= y0:
        return out
    yy, xx = np.mgrid[y0:y1, x0:x1]
    d0 = (xx - centre[0]) * u[0] + (yy - centre[1]) * u[1]
    d1 = (xx - centre[0]) * n[0] + (yy - centre[1]) * n[1]
    out[y0:y1, x0:x1] = ((d0 / max(1, length / 2)) ** 2 + (d1 / max(1, width / 2)) ** 2 <= 1).astype(np.uint8)
    return out


def crop_at_prior(image, cuticle, tip, width):
    length = np.linalg.norm(tip - cuticle)
    centre = (cuticle + tip) / 2
    side = max(24.0, max(length, width) * 2.4)
    matrix = np.array([[side / SIZE, 0, centre[0] - side / 2], [0, side / SIZE, centre[1] - side / 2]], dtype=np.float32)
    patch = cv2.warpAffine(image, matrix, (SIZE, SIZE), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT_101)
    return patch, matrix


def unwarp(mask, matrix, shape):
    return cv2.warpAffine(mask.astype(np.uint8), matrix, (shape[1], shape[0]), flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--train-metrics", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--hand-model", type=Path, required=True)
    parser.add_argument("--architecture", choices=("small_unet", "mobilenet"), default="small_unet")
    parser.add_argument("--threshold", type=float, default=0.5)
    parser.add_argument("--cleanup", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    train_metrics = json.loads(args.train_metrics.read_text())
    names = train_metrics.get("split", split_names(load_instances(args.data)))["test"]
    if args.architecture == "mobilenet":
        from train_mobilenet import MobileNailNet, clean_component
        model = MobileNailNet()
    else:
        model = SmallUNet()
        if args.cleanup:
            from train_mobilenet import clean_component
    model.load_state_dict(torch.load(args.model, weights_only=True, map_location="cpu"))
    model.eval()
    torch.set_num_threads(4)
    options = mp.tasks.vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(args.hand_model)),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        num_hands=2,
    )
    records = []
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as detector:
        for name in names:
            src = cv2.imread(str(args.data / "images" / name))
            lab = cv2.imread(str(args.data / "labels" / name), cv2.IMREAD_GRAYSCALE)
            scale = min(1.0, 640 / src.shape[1])
            wh = (round(src.shape[1] * scale), round(src.shape[0] * scale))
            image = cv2.resize(src, wh)
            gt = (cv2.resize(lab, wh, interpolation=cv2.INTER_NEAREST) > 127).astype(np.uint8)
            h, w = gt.shape
            result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB)))
            masks = {key: np.zeros_like(gt) for key in ("ellipse", "grabcut", "learned")}
            facings = []
            nails = 0
            for hand_index, landmarks in enumerate(result.hand_landmarks):
                pts = np.array([[p.x * w, p.y * h] for p in landmarks], dtype=np.float64)
                category = result.handedness[hand_index][0]
                facing = hand_facing(pts, category.category_name, category.score)
                facings.append(facing)
                if facing == "palm":
                    continue
                for _, cuticle, tip, width in predicted_priors(pts):
                    nails += 1
                    nail_ellipse = ellipse_mask(h, w, cuticle, tip, width)
                    masks["ellipse"] |= nail_ellipse
                    patch, matrix = crop_at_prior(image, cuticle, tip, width)
                    prior_patch = cv2.warpAffine(nail_ellipse, matrix, (SIZE, SIZE), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP)
                    masks["grabcut"] |= unwarp(grabcut_mask(patch, prior_patch), matrix, gt.shape)
                    rgb = cv2.cvtColor(patch, cv2.COLOR_BGR2RGB).transpose(2, 0, 1).copy()
                    tensor = torch.from_numpy(rgb).float()[None] / 255
                    with torch.inference_mode():
                        pred = (torch.sigmoid(model(tensor))[0, 0].numpy() > args.threshold).astype(np.uint8)
                    if args.cleanup:
                        pred = clean_component(pred)
                    masks["learned"] |= unwarp(pred, matrix, gt.shape)
            record = {"name": name, "hands": len(result.hand_landmarks), "facings": facings, "predicted_nails": nails,
                      "scores": {key: scores(mask, gt) for key, mask in masks.items()}}
            records.append(record)
            print(name[:8], f"hands={record['hands']} nails={nails}", {key: round(value["iou"], 3) for key, value in record["scores"].items()}, flush=True)
            overlay = image.copy()
            overlay[gt > 0] = (0.5 * overlay[gt > 0] + 0.5 * np.array([0, 0, 255])).astype(np.uint8)
            overlay[masks["learned"] > 0] = (0.5 * overlay[masks["learned"] > 0] + 0.5 * np.array([0, 255, 0])).astype(np.uint8)
            cv2.imwrite(str(args.out / f"{Path(name).stem}-overlay.jpg"), overlay)
    summary = {"caveat": "10 held-out files; dataset subjects unknown. Python GrabCut is approximate, and hand geometry mirrors the TypeScript constants. Red=ground truth, green=learned model in overlays.",
               "architecture": args.architecture, "threshold": args.threshold, "cleanup": args.cleanup,
               "images": len(records), "detected_images": sum(r["hands"] > 0 for r in records),
               "images_with_predicted_nails": sum(r["predicted_nails"] > 0 for r in records),
               "mean_union_iou": {key: float(np.mean([r["scores"][key]["iou"] for r in records])) for key in ("ellipse", "grabcut", "learned")},
               "mean_union_precision": {key: float(np.mean([r["scores"][key]["precision"] for r in records])) for key in ("ellipse", "grabcut", "learned")},
               "records": records}
    (args.out / "full_metrics.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps({key: summary[key] for key in ("images", "detected_images", "images_with_predicted_nails", "mean_union_iou", "mean_union_precision")}, indent=2))


if __name__ == "__main__":
    main()
