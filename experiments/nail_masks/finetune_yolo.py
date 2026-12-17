"""Fine-tune the Hugging Face nail YOLO for close-up, any-angle nail outlines.

Adds what its original training lacked: free rotation, zoomed close-ups (what
pass 2 of nail_snapshot.py sees), webcam softness, and the photos its authors
held out, minus our own validation and test photos (see nail_photos.py).
"""

from __future__ import annotations

import argparse
import os
import shutil
from pathlib import Path

import cv2
import numpy as np

os.environ.setdefault("YOLO_CONFIG_DIR", "/private/tmp/nailedit-yolo-config")
from ultralytics import YOLO  # noqa: E402

from nail_photos import load_splits  # noqa: E402

SIZE = 640


def write(folder: Path, split: str, name: str, image: np.ndarray, polygons: list[np.ndarray]) -> None:
    height, width = image.shape[:2]
    lines = []
    for polygon in polygons:
        canvas = np.zeros((height, width), np.uint8)
        cv2.fillPoly(canvas, [np.round(polygon).astype(np.int32)], 1)  # clips to the frame
        contours, _ = cv2.findContours(canvas, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        contour = max(contours, key=cv2.contourArea, default=None)
        if contour is None or cv2.contourArea(contour) < 12:
            continue
        points = contour[:: max(1, len(contour) // 80), 0] / [width, height]
        lines.append("0 " + " ".join(f"{v:.6f}" for v in points.ravel()))
    cv2.imwrite(str(folder / "images" / split / f"{name}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 95])
    (folder / "labels" / split / f"{name}.txt").write_text("\n".join(lines))


def build(roboflow: Path, cc0: Path, folder: Path) -> None:
    shutil.rmtree(folder, ignore_errors=True)
    rng = np.random.default_rng(20261215)
    splits = load_splits(roboflow, cc0)
    print({k: len(v) for k, v in splits.items()}, flush=True)
    for split in ("train", "val"):
        (folder / "images" / split).mkdir(parents=True)
        (folder / "labels" / split).mkdir(parents=True)
        for index, photo in enumerate(splits[split]):
            image = photo.image()
            write(folder, split, f"{index:05d}", image, photo.polygons)
            # CC0 photos are sharper and undistorted, so they give more close-ups.
            wanted = 4 * len(photo.polygons) if photo.origin == "cc0" else 1
            big = [p for p in photo.polygons if np.ptp(p, axis=0).max() >= 25]
            for j in range(wanted if big else 0):
                polygon = big[j % len(big)] if photo.origin == "cc0" else big[rng.integers(len(big))]
                low, high = polygon.min(0), polygon.max(0)
                side = max(high - low) * rng.uniform(1.8, 6.5)
                center = (low + high) / 2 + rng.uniform(-0.1, 0.1, 2) * side
                scale = SIZE / side
                matrix = np.array([[scale, 0, SIZE / 2 - center[0] * scale], [0, scale, SIZE / 2 - center[1] * scale]])
                close = cv2.warpAffine(image, matrix, (SIZE, SIZE), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
                if rng.random() < 0.5:  # webcam nails are only tens of pixels long
                    small = int(rng.integers(70, 300))
                    close = cv2.resize(close, (small, small), interpolation=cv2.INTER_AREA)
                    close = cv2.imdecode(cv2.imencode(".jpg", close, [1, int(rng.integers(75, 96))])[1], 1)
                    close = cv2.resize(close, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC)
                write(folder, split, f"{index:05d}-{j}", close, [p @ matrix[:, :2].T + matrix[:, 2] for p in photo.polygons])
    (folder / "data.yaml").write_text(f"path: {folder.resolve()}\ntrain: images/train\nval: images/val\nnames:\n  0: Nail\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--roboflow", type=Path, required=True)
    parser.add_argument("--cc0", type=Path, required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=8)
    args = parser.parse_args()
    build(args.roboflow, args.cc0, args.work / "data")
    YOLO(args.model, task="segment").train(
        data=str(args.work / "data" / "data.yaml"), epochs=args.epochs, imgsz=SIZE, batch=16, device="mps",
        optimizer="AdamW", lr0=2e-4, lrf=0.05, warmup_epochs=0.5, seed=20261215,
        degrees=180, scale=0.4, translate=0.1, fliplr=0.5, mosaic=0.0, erasing=0.0, hsv_v=0.4,
        overlap_mask=False, mask_ratio=2, workers=4, project=str(args.work.resolve()), name="run",
        exist_ok=True, save_period=1, plots=False)


if __name__ == "__main__":
    main()
