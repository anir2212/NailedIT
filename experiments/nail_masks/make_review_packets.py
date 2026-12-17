"""Package existing training polygons and crops for the local browser editor.

The output embeds PALM source images, so keep it in prototype-results/ (ignored
by git) or another private local directory. Do not publish the packets.
"""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

from PIL import Image


FINGERS = ("Thumb", "Index", "Middle", "Ring", "Pinky")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--labels", type=Path, required=True)
    parser.add_argument("--crops", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--names", nargs="+", required=True)
    args = parser.parse_args()
    labels = json.loads(args.labels.read_text())
    train = {item["crop"]: item for item in labels["train"]}
    args.out.mkdir(parents=True, exist_ok=True)
    for name in args.names:
        if name not in train:
            raise ValueError(f"Not a training crop: {name}")
        finger = Path(name).stem.rsplit("-", 1)[-1]
        if finger not in FINGERS:
            raise ValueError(f"Cannot identify finger in {name}")
        path = args.crops / name
        with Image.open(path) as image:
            width, height = image.size
        item = train[name]
        finger_labels = {key: {"view": "front", "visibility": "uncertain", "polygon": []} for key in FINGERS}
        finger_labels[finger] = {"view": item["view"], "visibility": item["visibility"], "polygon": item["polygon"]}
        payload = {
            "version": 2, "width": width, "height": height,
            "image": "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii"),
            "sourceCrop": name, "targetFinger": finger, "sourceSplit": "train",
            "dataset": "PALM sample; noncommercial research review",
            "labels": finger_labels, "baselineMasks": [],
        }
        output = args.out / f"{Path(name).stem}.review.json"
        output.write_text(json.dumps(payload, separators=(",", ":")))
        print(output)


if __name__ == "__main__":
    main()
