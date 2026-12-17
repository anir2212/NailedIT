"""Extract high-resolution fingertip crops from locally downloaded PALM views.

The crops are annotation targets, not ground truth. Keep downloaded images and
generated crops outside git. Each crop has a JSON record mapping its pixels to
the source frame, so hand-drawn polygons can be checked in context.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np


FINGERS = [(4, "Thumb"), (8, "Index"), (12, "Middle"), (16, "Ring"), (20, "Pinky")]
SIZE = 256
SIDE = 280


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--images", type=Path, required=True)
    parser.add_argument("--hand-model", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    options = mp.tasks.vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(args.hand_model)),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        num_hands=1,
    )
    records = []
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as detector:
        for path in sorted(args.images.glob("*.jpg")):
            if "sheet" in path.stem or "tips" in path.stem:
                continue
            image = cv2.imread(str(path))
            if image is None:
                continue
            height, width = image.shape[:2]
            small = cv2.resize(image, (640, round(640 * height / width)))
            result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(small, cv2.COLOR_BGR2RGB)))
            if not result.hand_landmarks:
                continue
            for index, finger in FINGERS:
                tip = result.hand_landmarks[0][index]
                cx, cy = round(tip.x * width), round(tip.y * height)
                # Output coordinate -> original coordinate, including reflected borders.
                matrix = np.array([[SIDE / SIZE, 0, cx - SIDE / 2], [0, SIDE / SIZE, cy - SIDE / 2]], np.float32)
                patch = cv2.warpAffine(image, matrix, (SIZE, SIZE), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT_101)
                filename = f"{path.stem}-{finger}.png"
                cv2.imwrite(str(args.out / filename), patch)
                records.append({"crop": filename, "source": path.name, "finger": finger, "center": [cx, cy], "side": SIDE, "size": SIZE})
    (args.out / "crops.json").write_text(json.dumps(records, indent=2))
    print(f"wrote {len(records)} fingertip crops to {args.out}")


if __name__ == "__main__":
    main()
