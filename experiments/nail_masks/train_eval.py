"""Reproducible nail-plate segmentation experiment on the CC0 vpapenko dataset.

The ground-truth components locate the evaluation crops. Scores therefore
measure *conditional segmentation*, not hand/nail detection or tracking.
No dataset images or trained weights are checked into the repository.

Run with PYTHONPATH pointing to a temporary directory containing OpenCV:
  python3 experiments/nail_masks/train_eval.py --data /path/to/dataset --out /tmp/nail-experiment
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import time
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader, Dataset


SIZE = 128
SEED = 20261215


@dataclass(frozen=True)
class Instance:
    name: str
    index: int
    image: np.ndarray
    mask: np.ndarray
    box: tuple[int, int, int, int]


def load_instances(root: Path) -> list[Instance]:
    result = []
    for path in sorted((root / "images").glob("*.jpg")):
        label_path = root / "labels" / path.name
        image = cv2.imread(str(path), cv2.IMREAD_COLOR)
        label = cv2.imread(str(label_path), cv2.IMREAD_GRAYSCALE)
        if image is None or label is None or image.shape[:2] != label.shape:
            raise ValueError(f"Missing or mismatched image/label: {path.name}")
        binary = (label > 127).astype(np.uint8)
        count, ids, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
        for index in range(1, count):
            x, y, w, h, area = map(int, stats[index])
            if area < 75 or w < 6 or h < 6:
                continue
            result.append(Instance(path.name, index, image, (ids == index).astype(np.uint8), (x, y, w, h)))
    return result


def split_names(instances: list[Instance]) -> dict[str, list[str]]:
    names = sorted({item.name for item in instances})
    random.Random(SEED).shuffle(names)
    n_test = max(1, round(len(names) * 0.2))
    n_val = max(1, round(len(names) * 0.15))
    return {"train": names[n_test + n_val :], "val": names[n_test : n_test + n_val], "test": names[:n_test]}


def crop(item: Instance, jitter: float, scale: float) -> tuple[np.ndarray, np.ndarray, tuple[float, float, float]]:
    x, y, w, h = item.box
    span = max(w, h)
    side = max(16.0, span * scale)
    cx = x + w / 2 + jitter * span
    cy = y + h / 2 - jitter * span * 0.55
    x0 = cx - side / 2
    y0 = cy - side / 2
    matrix = np.array([[side / SIZE, 0, x0], [0, side / SIZE, y0]], dtype=np.float32)
    image = cv2.warpAffine(item.image, matrix, (SIZE, SIZE), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT_101)
    mask = cv2.warpAffine(item.mask, matrix, (SIZE, SIZE), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT)
    return image, mask, (cx, cy, side)


def stable_jitter(item: Instance) -> float:
    key = f"{item.name}:{item.index}:{SEED}".encode()
    value = int.from_bytes(hashlib.sha256(key).digest()[:4], "little") / 2**32
    return (value * 2 - 1) * 0.18


class NailCrops(Dataset):
    def __init__(self, items: list[Instance], augment: bool):
        self.items = items
        self.augment = augment

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, index: int):
        item = self.items[index]
        jitter = random.uniform(-0.25, 0.25) if self.augment else stable_jitter(item)
        scale = random.uniform(2.1, 2.8) if self.augment else 2.4
        image, mask, _ = crop(item, jitter, scale)
        if self.augment:
            turns = random.randrange(4)
            image = np.rot90(image, turns)
            mask = np.rot90(mask, turns)
            if random.random() < 0.5:
                image = np.fliplr(image)
                mask = np.fliplr(mask)
            image = np.clip(image.astype(np.float32) * random.uniform(0.8, 1.2) + random.uniform(-15, 15), 0, 255).astype(np.uint8)
        rgb = cv2.cvtColor(np.ascontiguousarray(image), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(np.ascontiguousarray(rgb.transpose(2, 0, 1))).float() / 255
        y = torch.from_numpy(np.ascontiguousarray(mask[None])).float()
        return x, y


def block(ch_in: int, ch_out: int) -> nn.Sequential:
    return nn.Sequential(
        nn.Conv2d(ch_in, ch_out, 3, padding=1), nn.GroupNorm(4, ch_out), nn.ReLU(inplace=True),
        nn.Conv2d(ch_out, ch_out, 3, padding=1), nn.GroupNorm(4, ch_out), nn.ReLU(inplace=True),
    )


class SmallUNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.e1 = block(3, 16)
        self.e2 = block(16, 32)
        self.e3 = block(32, 64)
        self.mid = block(64, 96)
        self.d3 = block(96 + 64, 64)
        self.d2 = block(64 + 32, 32)
        self.d1 = block(32 + 16, 16)
        self.out = nn.Conv2d(16, 1, 1)
        self.pool = nn.MaxPool2d(2)

    def forward(self, x):
        a = self.e1(x)
        b = self.e2(self.pool(a))
        c = self.e3(self.pool(b))
        z = self.mid(self.pool(c))
        z = self.d3(torch.cat((nn.functional.interpolate(z, size=c.shape[-2:], mode="bilinear", align_corners=False), c), 1))
        z = self.d2(torch.cat((nn.functional.interpolate(z, size=b.shape[-2:], mode="bilinear", align_corners=False), b), 1))
        z = self.d1(torch.cat((nn.functional.interpolate(z, size=a.shape[-2:], mode="bilinear", align_corners=False), a), 1))
        return self.out(z)


def loss_fn(logits, target):
    bce = nn.functional.binary_cross_entropy_with_logits(logits, target)
    p = torch.sigmoid(logits)
    intersection = (p * target).sum((2, 3))
    dice = 1 - ((2 * intersection + 1) / (p.sum((2, 3)) + target.sum((2, 3)) + 1)).mean()
    return bce + dice


def scores(pred: np.ndarray, gt: np.ndarray) -> dict[str, float]:
    p, g = pred.astype(bool), gt.astype(bool)
    tp = np.count_nonzero(p & g)
    fp = np.count_nonzero(p & ~g)
    fn = np.count_nonzero(~p & g)
    return {"iou": tp / max(1, tp + fp + fn), "precision": tp / max(1, tp + fp), "recall": tp / max(1, tp + fn)}


def prior_masks(item: Instance, gt_crop: np.ndarray, jitter: float) -> tuple[np.ndarray, np.ndarray]:
    """Oracle bbox size plus a noisy centre; scores are upper bounds on real tracking."""
    x, y, w, h = item.box
    _, _, side = crop(item, jitter, 2.4)[2]
    span = max(w, h)
    cx = SIZE / 2 - jitter * span / side * SIZE
    cy = SIZE / 2 + jitter * span * 0.55 / side * SIZE
    # The target size comes from its annotation, so this is an optimistic baseline.
    rx = max(2, round(w / side * SIZE * 0.52))
    ry = max(2, round(h / side * SIZE * 0.52))
    ellipse = np.zeros((SIZE, SIZE), np.uint8)
    cv2.ellipse(ellipse, (round(cx), round(cy)), (rx, ry), 0, 0, 360, 1, -1)
    return ellipse, gt_crop


def grabcut_mask(image: np.ndarray, ellipse: np.ndarray) -> np.ndarray:
    # Approximate the browser baseline's seeded GrabCut on the same crop.
    init = np.full((SIZE, SIZE), cv2.GC_BGD, np.uint8)
    outer = cv2.dilate(ellipse, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    init[outer > 0] = cv2.GC_PR_BGD
    init[ellipse > 0] = cv2.GC_PR_FGD
    core = cv2.erode(ellipse, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    init[core > 0] = cv2.GC_FGD
    if np.count_nonzero(core) < 10:
        return ellipse
    try:
        cv2.grabCut(image, init, None, np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64), 5, cv2.GC_INIT_WITH_MASK)
        return np.isin(init, [cv2.GC_FGD, cv2.GC_PR_FGD]).astype(np.uint8)
    except cv2.error:
        return ellipse


@torch.inference_mode()
def eval_model(model: nn.Module, items: list[Instance]) -> list[float]:
    model.eval()
    result = []
    for x, y in DataLoader(NailCrops(items, augment=False), batch_size=16):
        pred = (torch.sigmoid(model(x)) > 0.5).numpy()
        for p, g in zip(pred, y.numpy()):
            result.append(scores(p[0], g[0])["iou"])
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=16)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    instances = load_instances(args.data)
    split = split_names(instances)
    items = {key: [item for item in instances if item.name in names] for key, names in split.items()}
    print("images", {key: len(names) for key, names in split.items()}, "instances", {key: len(value) for key, value in items.items()}, flush=True)
    model = SmallUNet()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.001)
    train_loader = DataLoader(NailCrops(items["train"], augment=True), batch_size=12, shuffle=True)
    best = -1.0
    history = []
    t0 = time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        total = 0.0
        for x, y in train_loader:
            optimizer.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            optimizer.step()
            total += float(loss.detach()) * len(x)
        val_iou = float(np.mean(eval_model(model, items["val"])))
        history.append({"epoch": epoch + 1, "train_loss": total / len(items["train"]), "val_iou": val_iou})
        print(f"epoch {epoch + 1}/{args.epochs}: loss {history[-1]['train_loss']:.4f}, val IoU {val_iou:.3f}", flush=True)
        if val_iou > best:
            best = val_iou
            torch.save(model.state_dict(), args.out / "small_unet.pt")
    model.load_state_dict(torch.load(args.out / "small_unet.pt", weights_only=True))
    learned = eval_model(model, items["test"])
    ellipse_scores = []
    grabcut_scores = []
    for item in items["test"]:
        jitter = stable_jitter(item)
        image, gt, _ = crop(item, jitter, 2.4)
        ellipse, _ = prior_masks(item, gt, jitter)
        ellipse_scores.append(scores(ellipse, gt)["iou"])
        grabcut_scores.append(scores(grabcut_mask(image, ellipse), gt)["iou"])
    summary = {
        "dataset": "vpapenko/nails-segmentation-dataset (CC0), 52 source images",
        "caveat": "Test crops and approximate target dimensions come from ground-truth masks; this measures conditional segmentation, not detection/tracking. Images are split by file, not known person identity.",
        "seed": SEED,
        "images": {key: len(names) for key, names in split.items()},
        "instances": {key: len(value) for key, value in items.items()},
        "epochs": args.epochs,
        "training_seconds": round(time.monotonic() - t0, 1),
        "best_validation_iou": best,
        "test_mean_iou": {"ellipse": float(np.mean(ellipse_scores)), "grabcut": float(np.mean(grabcut_scores)), "small_unet": float(np.mean(learned))},
        "test_median_iou": {"ellipse": float(np.median(ellipse_scores)), "grabcut": float(np.median(grabcut_scores)), "small_unet": float(np.median(learned))},
        "split": split,
        "history": history,
    }
    (args.out / "metrics.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps({key: summary[key] for key in ("training_seconds", "best_validation_iou", "test_mean_iou", "test_median_iou")}, indent=2))


if __name__ == "__main__":
    main()
