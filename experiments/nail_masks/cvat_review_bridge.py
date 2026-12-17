"""Move selected training polygons between this experiment and CVAT COCO 1.0.

The exported images contain PALM samples. Keep generated files local/private.
"""

from __future__ import annotations

import argparse
import json
import math
import zipfile
from pathlib import Path

from PIL import Image


def area(points: list[list[float]]) -> float:
    return abs(sum(x * points[(i + 1) % len(points)][1] - y * points[(i + 1) % len(points)][0]
                   for i, (x, y) in enumerate(points))) / 2


def pack(args: argparse.Namespace) -> None:
    data = json.loads(args.labels.read_text())
    train = {item["crop"]: item for item in data["train"]}
    if len(set(args.names)) != len(args.names):
        raise ValueError("Crop names must be unique")
    args.out.mkdir(parents=True, exist_ok=True)
    images, annotations = [], []
    with zipfile.ZipFile(args.out / "images.zip", "w", zipfile.ZIP_STORED) as archive:
        for image_id, name in enumerate(args.names, start=1):
            if name not in train:
                raise ValueError(f"Not a training crop: {name}")
            item = train[name]
            points = item["polygon"]
            if item["visibility"] not in ("visible", "partial") or len(points) < 3:
                raise ValueError(f"Need an existing visible polygon: {name}")
            image_path = args.crops / name
            with Image.open(image_path) as image:
                width, height = image.size
            if (width, height) != (256, 256):
                raise ValueError(f"Unexpected crop dimensions: {name}")
            archive.write(image_path, arcname=name)
            images.append({"id": image_id, "file_name": name, "width": width, "height": height})
            xs, ys = [p[0] for p in points], [p[1] for p in points]
            annotations.append({
                "id": image_id, "image_id": image_id, "category_id": 1,
                "segmentation": [[coordinate for point in points for coordinate in point]],
                "area": area(points),
                "bbox": [min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)],
                "iscrowd": 0,
            })
    coco = {
        "info": {"description": "Nail plate polygon review; private noncommercial research"},
        "licenses": [],
        "images": images,
        "annotations": annotations,
        "categories": [{"id": 1, "name": "nail", "supercategory": "nail"}],
    }
    (args.out / "annotations.json").write_text(json.dumps(coco, indent=2) + "\n")
    print(f"Prepared {len(images)} images and polygons in {args.out}")


def read_coco(path: Path) -> dict:
    if path.suffix.lower() != ".zip":
        return json.loads(path.read_text())
    with zipfile.ZipFile(path) as archive:
        names = [name for name in archive.namelist() if name.endswith(".json") and "instances_" in Path(name).name]
        if len(names) != 1:
            raise ValueError(f"Expected one COCO instances_*.json in {path}; found {names}")
        return json.loads(archive.read(names[0]))


def ingest(args: argparse.Namespace) -> None:
    if args.out.resolve() == args.labels.resolve():
        raise ValueError("Output must differ from original labels")
    data = json.loads(args.labels.read_text())
    train = {item["crop"]: item for item in data["train"]}
    coco = read_coco(args.coco)
    nail_ids = {category["id"] for category in coco["categories"] if category["name"] == "nail"}
    if len(nail_ids) != 1:
        raise ValueError("COCO export must contain exactly one 'nail' category")
    images = coco["images"]
    if len({image["id"] for image in images}) != len(images):
        raise ValueError("Duplicate image IDs")
    image_by_id = {image["id"]: image for image in images}
    names = [Path(image["file_name"]).name for image in images]
    if len(set(names)) != len(names) or any(name not in train for name in names):
        raise ValueError("Duplicate or unknown crop name in CVAT export")
    if any((image["width"], image["height"]) != (256, 256) for image in images):
        raise ValueError("Unexpected crop dimensions in CVAT export")
    by_image: dict[int, list] = {image["id"]: [] for image in images}
    for annotation in coco["annotations"]:
        if annotation["image_id"] not in image_by_id or annotation["category_id"] not in nail_ids:
            raise ValueError("Unknown image or non-nail annotation")
        by_image[annotation["image_id"]].append(annotation)
    for image in images:
        found = by_image[image["id"]]
        if len(found) != 1:
            raise ValueError(f"Expected one corrected nail polygon for {image['file_name']}; found {len(found)}")
        segmentation = found[0].get("segmentation")
        if not isinstance(segmentation, list) or len(segmentation) != 1 or not isinstance(segmentation[0], list):
            raise ValueError(f"Use one polygon, not a brush/RLE mask: {image['file_name']}")
        flat = segmentation[0]
        if len(flat) < 6 or len(flat) % 2:
            raise ValueError(f"Invalid polygon: {image['file_name']}")
        if any(not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or not 0 <= value < 256 for value in flat):
            raise ValueError(f"Polygon outside crop: {image['file_name']}")
        points = [[round(flat[i]), round(flat[i + 1])] for i in range(0, len(flat), 2)]
        if area(points) < 1:
            raise ValueError(f"Degenerate polygon: {image['file_name']}")
        train[Path(image["file_name"]).name]["polygon"] = points
        train[Path(image["file_name"]).name]["reviewed_by_user"] = True
    data["note"] = data.get("note", "") + f" CVAT-reviewed training labels: {', '.join(sorted(names))}."
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, indent=2) + "\n")
    print(f"Imported {len(names)} corrected polygons into {args.out}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    pack_parser = sub.add_parser("pack", help="Prepare image ZIP and COCO annotations for CVAT")
    pack_parser.add_argument("--labels", type=Path, required=True)
    pack_parser.add_argument("--crops", type=Path, required=True)
    pack_parser.add_argument("--out", type=Path, required=True)
    pack_parser.add_argument("--names", nargs="+", required=True)
    import_parser = sub.add_parser("import", help="Import corrected CVAT COCO annotations")
    import_parser.add_argument("--labels", type=Path, required=True)
    import_parser.add_argument("--coco", type=Path, required=True)
    import_parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    (pack if args.command == "pack" else ingest)(args)


if __name__ == "__main__":
    main()
