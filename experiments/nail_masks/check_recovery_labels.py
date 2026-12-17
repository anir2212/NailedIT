"""Validate crop labels, source provenance, and subject group boundaries."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import cv2
import numpy as np


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--labels", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, default=Path(__file__).with_name("recovery_palm_manifest.json"))
    parser.add_argument("--crops", type=Path, required=True)
    args = parser.parse_args()
    labels = json.loads(args.labels.read_text())
    manifest = json.loads(args.manifest.read_text())
    roles = {entry["subject"]: entry["split"] for entry in manifest["images"]}
    sources = {(entry["subject"], entry["frame"], entry["camera"]) for entry in manifest["images"]}
    seen = set()
    counts = {}
    for split in ("train", "validation", "test"):
        counts[split] = Counter()
        for item in labels[split]:
            crop = item["crop"]
            if crop in seen:
                raise ValueError(f"Duplicate crop label: {crop}")
            seen.add(crop)
            subject, frame, camera, _ = crop.split("-", 3)
            if roles[subject] != split or (subject, frame, camera) not in sources:
                raise ValueError(f"Wrong split or missing provenance: {crop}")
            image = cv2.imread(str(args.crops / crop))
            if image is None or image.shape[:2] != (256, 256):
                raise ValueError(f"Missing or wrong-size crop: {crop}")
            visibility = item["visibility"]
            polygon = np.asarray(item["polygon"], np.int32)
            if visibility in ("none", "uncertain") and len(polygon):
                raise ValueError(f"Nonempty polygon for {visibility}: {crop}")
            if visibility in ("visible", "partial"):
                if polygon.ndim != 2 or polygon.shape[1] != 2 or len(polygon) < 3:
                    raise ValueError(f"Missing polygon for visible plate: {crop}")
                if ((polygon < 0) | (polygon > 255)).any():
                    raise ValueError(f"Polygon outside crop: {crop}")
                mask = np.zeros((256, 256), np.uint8)
                cv2.fillPoly(mask, [polygon], 1)
                if mask.sum() < 20:
                    raise ValueError(f"Implausibly small polygon: {crop}")
            counts[split][visibility] += 1
    print(json.dumps({split: dict(count) for split, count in counts.items()}, indent=2))


if __name__ == "__main__":
    main()
