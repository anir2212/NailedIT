"""Apply user-corrected training polygons without overwriting the originals."""

from __future__ import annotations

import argparse
import json
from pathlib import Path


FINGERS = ("Thumb", "Index", "Middle", "Ring", "Pinky")
VISIBILITY = ("visible", "partial", "none", "uncertain")
VIEWS = ("front", "oblique", "edge")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--labels", type=Path, required=True, help="Original split labels JSON")
    parser.add_argument("--edits", type=Path, nargs="+", required=True, help="Exported browser annotation JSON files")
    parser.add_argument("--out", type=Path, required=True, help="New label JSON; original is never modified")
    args = parser.parse_args()
    if args.out.resolve() == args.labels.resolve():
        raise ValueError("Output must differ from original labels")
    data = json.loads(args.labels.read_text())
    train = {item["crop"]: item for item in data["train"]}
    seen = set()
    for path in args.edits:
        edit = json.loads(path.read_text())
        crop, finger = edit.get("sourceCrop"), edit.get("targetFinger")
        if edit.get("sourceSplit") != "train" or crop not in train or finger not in FINGERS:
            raise ValueError(f"Not a recognized training crop: {path}")
        if crop in seen or Path(crop).stem.rsplit("-", 1)[-1] != finger:
            raise ValueError(f"Duplicate crop or mismatched finger: {path}")
        seen.add(crop)
        if (edit.get("width"), edit.get("height")) != (256, 256):
            raise ValueError(f"Unexpected crop dimensions: {path}")
        label = edit.get("labels", {}).get(finger, {})
        view, visibility, polygon = label.get("view"), label.get("visibility"), label.get("polygon")
        if view not in VIEWS or visibility not in VISIBILITY or not isinstance(polygon, list):
            raise ValueError(f"Invalid view, visibility, or polygon: {path}")
        if visibility in ("visible", "partial") and len(polygon) < 3:
            raise ValueError(f"Visible nail needs at least three points: {path}")
        if visibility == "none" and polygon:
            raise ValueError(f"Hidden nail must have an empty polygon: {path}")
        points = []
        for point in polygon:
            if not isinstance(point, list) or len(point) != 2 or any(not isinstance(v, (int, float)) or isinstance(v, bool) or not 0 <= v < 256 for v in point):
                raise ValueError(f"Polygon point outside crop: {path}")
            points.append([round(point[0]), round(point[1])])
        train[crop].update({"view": view, "visibility": visibility, "polygon": points, "reviewed_by_user": True})
    data["note"] = data.get("note", "") + f" User-corrected training labels: {', '.join(sorted(seen))}."
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, indent=2) + "\n")
    print(f"Wrote {len(seen)} corrected training labels to {args.out}")


if __name__ == "__main__":
    main()
