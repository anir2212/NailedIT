"""Nail photos with human masks, split so no test photo has a near-copy elsewhere.

Roboflow's published splits share photos, and contain the CC0 set. Here `test`
and `val` keep only Roboflow test/valid images with no lookalike (mirror images
included) and no shared source name in any other pool.
"""

from __future__ import annotations

import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from train_eval import load_instances


@dataclass
class Photo:
    path: Path
    polygons: list[np.ndarray]  # one float array per nail, photo pixels
    origin: str  # train, valid, test or cc0

    def image(self) -> np.ndarray:
        return cv2.imread(str(self.path), cv2.IMREAD_COLOR)

    @property
    def source(self) -> str:
        return self.path.name.split(".rf.")[0].removesuffix("_jpg").removesuffix(".jpg")


def fingerprint(path: Path) -> np.ndarray:
    gray = cv2.resize(cv2.imread(str(path), cv2.IMREAD_GRAYSCALE), (64, 64), interpolation=cv2.INTER_AREA).astype(np.float32)
    tiny = cv2.resize(cv2.GaussianBlur(gray, (0, 0), 1), (16, 16), interpolation=cv2.INTER_AREA)
    tiny -= tiny.mean()
    return tiny.ravel() / (np.linalg.norm(tiny) + 1e-6)


def lookalikes(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    mirrored = b.reshape(-1, 16, 16)[:, :, ::-1].reshape(len(b), -1)
    return np.maximum(a @ b.T, a @ mirrored.T).max(1) > 0.95


def read_roboflow(root: Path, split: str) -> list[Photo]:
    folder = root / split
    data = json.loads(next(folder.glob("*.json")).read_text())
    shapes = defaultdict(list)
    for item in data["annotations"]:
        parts = [np.asarray(p, np.float32).reshape(-1, 2) for p in item["segmentation"] if len(p) >= 6]
        if parts:
            shapes[item["image_id"]].append(max(parts, key=lambda p: cv2.contourArea(p)))
    return [Photo(folder / i["file_name"], shapes[i["id"]], split) for i in data["images"]]


def read_cc0(root: Path) -> list[Photo]:
    shapes = defaultdict(list)
    for nail in load_instances(root):
        contours, _ = cv2.findContours(nail.mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        contour = max(contours, key=cv2.contourArea)[:, 0].astype(np.float32)
        shapes[nail.name].append(contour[::max(1, len(contour) // 100)])
    return [Photo(root / "images" / name, polygons, "cc0") for name, polygons in shapes.items()]


def load_splits(roboflow: Path, cc0: Path, val_count: int = 120) -> dict[str, list[Photo]]:
    pools = {s: read_roboflow(roboflow, s) for s in ("train", "valid", "test")} | {"cc0": read_cc0(cc0)}
    prints = {k: np.array([fingerprint(p.path) for p in v]) for k, v in pools.items()}

    def isolated(pool: str) -> list[Photo]:
        others = [k for k in pools if k != pool]
        bad = np.logical_or.reduce([lookalikes(prints[pool], prints[k]) for k in others])
        names = {p.source for k in others for p in pools[k]}
        return [p for p, b in zip(pools[pool], bad) if not b and p.source not in names]

    test = isolated("test")
    candidates = isolated("valid")
    order = np.random.default_rng(20261215).permutation(len(candidates))[:val_count]
    val = [candidates[i] for i in sorted(order)]
    held = np.array([fingerprint(p.path) for p in [*val, *test]])
    names = {p.source for p in [*val, *test]}
    train = [p for k in pools for p, b in zip(pools[k], lookalikes(prints[k], held)) if not b and p.source not in names]
    return {"train": train, "val": val, "test": test}
