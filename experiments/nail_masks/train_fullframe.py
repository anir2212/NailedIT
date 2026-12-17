"""Fine-tune the crop model to segment nails without hand landmarks.

Full images are letterboxed to 320x320, preserving aspect ratio. This tests the
localization bottleneck found in full_eval.py on the same fixed image split.
"""

from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from torch.utils.data import DataLoader, Dataset

from train_eval import SEED, load_instances, scores, split_names
from train_mobilenet import MobileNailNet, loss_fn


SIZE = 320


def letterbox(image: np.ndarray, label: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    h, w = image.shape[:2]
    scale = min(SIZE / w, SIZE / h)
    nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    x0, y0 = (SIZE - nw) // 2, (SIZE - nh) // 2
    out = np.full((SIZE, SIZE, 3), 114, np.uint8)
    mask = np.zeros((SIZE, SIZE), np.uint8)
    out[y0 : y0 + nh, x0 : x0 + nw] = cv2.resize(image, (nw, nh))
    mask[y0 : y0 + nh, x0 : x0 + nw] = cv2.resize(label, (nw, nh), interpolation=cv2.INTER_NEAREST)
    return out, mask


class WholeImages(Dataset):
    def __init__(self, root: Path, names: list[str], augment: bool):
        self.root, self.names, self.augment = root, names, augment

    def __len__(self):
        return len(self.names)

    def __getitem__(self, index):
        name = self.names[index]
        image = cv2.imread(str(self.root / "images" / name))
        label = (cv2.imread(str(self.root / "labels" / name), cv2.IMREAD_GRAYSCALE) > 127).astype(np.uint8)
        image, label = letterbox(image, label)
        if self.augment:
            turns = random.randrange(4)
            image, label = np.rot90(image, turns), np.rot90(label, turns)
            if random.random() < 0.5:
                image, label = np.fliplr(image), np.fliplr(label)
            image = np.clip(image.astype(np.float32) * random.uniform(0.8, 1.2) + random.uniform(-15, 15), 0, 255).astype(np.uint8)
        rgb = cv2.cvtColor(np.ascontiguousarray(image), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(np.ascontiguousarray(rgb.transpose(2, 0, 1))).float() / 255
        y = torch.from_numpy(np.ascontiguousarray(label[None])).float()
        return x, y


@torch.inference_mode()
def probabilities(model, dataset):
    model.eval()
    pairs = []
    for x, y in DataLoader(dataset, batch_size=4):
        p = torch.sigmoid(model(x)).numpy()
        for a, b in zip(p, y.numpy()):
            pairs.append((a[0], b[0]))
    return pairs


def evaluate(pairs, threshold: float):
    return [scores(p > threshold, gt) for p, gt in pairs]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--crop-checkpoint", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=20)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    random.seed(SEED + 1)
    np.random.seed(SEED + 1)
    torch.manual_seed(SEED + 1)
    torch.set_num_threads(4)
    split = split_names(load_instances(args.data))
    datasets = {key: WholeImages(args.data, names, augment=key == "train") for key, names in split.items()}
    model = MobileNailNet()
    model.load_state_dict(torch.load(args.crop_checkpoint, weights_only=True, map_location="cpu"))
    optimizer = torch.optim.AdamW([
        {"params": model.encoder.parameters(), "lr": 0.00004},
        {"params": list(model.center.parameters()) + list(model.d8.parameters()) + list(model.d16.parameters()) + list(model.d32.parameters()) + list(model.d64.parameters()) + list(model.d128.parameters()) + list(model.out.parameters()), "lr": 0.0004},
    ], weight_decay=0.01)
    loader = DataLoader(datasets["train"], batch_size=4, shuffle=True)
    best, best_epoch = -1.0, 0
    history = []
    started = time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        total = 0.0
        for x, y in loader:
            optimizer.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            optimizer.step()
            total += float(loss.detach()) * len(x)
        val = probabilities(model, datasets["val"])
        val_iou = float(np.mean([r["iou"] for r in evaluate(val, 0.5)]))
        history.append({"epoch": epoch + 1, "train_loss": total / len(datasets["train"]), "val_iou_0_5": val_iou})
        print(f"epoch {epoch+1}/{args.epochs}: loss {history[-1]['train_loss']:.4f}, val IoU {val_iou:.3f}", flush=True)
        if val_iou > best:
            best, best_epoch = val_iou, epoch + 1
            torch.save(model.state_dict(), args.out / "fullframe_mobilenet_nail.pt")
    model.load_state_dict(torch.load(args.out / "fullframe_mobilenet_nail.pt", weights_only=True))
    val = probabilities(model, datasets["val"])
    choices = [(float(np.mean([r["iou"] for r in evaluate(val, t)])), t) for t in (0.3, 0.4, 0.5, 0.6, 0.7)]
    selected_val, threshold = max(choices)
    test = probabilities(model, datasets["test"])
    test_scores = evaluate(test, threshold)
    metrics = {
        "dataset": "vpapenko/nails-segmentation-dataset, CC0",
        "caveat": "52 images; unknown subjects; same split as crop experiment. Full images letterboxed to 320 px, so very small nails lose detail.",
        "seed": SEED + 1,
        "images": {key: len(names) for key, names in split.items()},
        "epochs": args.epochs,
        "best_epoch": best_epoch,
        "training_seconds": round(time.monotonic() - started, 1),
        "best_validation_iou_at_0_5": best,
        "selected_validation_iou": selected_val,
        "selected_threshold": threshold,
        "test_mean_iou": float(np.mean([r["iou"] for r in test_scores])),
        "test_mean_precision": float(np.mean([r["precision"] for r in test_scores])),
        "test_mean_recall": float(np.mean([r["recall"] for r in test_scores])),
        "test_per_image": [{"name": name, **score} for name, score in zip(split["test"], test_scores)],
        "history": history,
    }
    (args.out / "metrics.json").write_text(json.dumps(metrics, indent=2))
    for name, (p, gt) in zip(split["test"], test):
        raw = cv2.imread(str(args.data / "images" / name))
        label = (cv2.imread(str(args.data / "labels" / name), cv2.IMREAD_GRAYSCALE) > 127).astype(np.uint8)
        image, _ = letterbox(raw, label)
        overlay = image.copy()
        overlay[gt > 0] = (overlay[gt > 0] * 0.5 + np.array([0, 0, 255]) * 0.5).astype(np.uint8)
        pred = p > threshold
        overlay[pred] = (overlay[pred] * 0.5 + np.array([0, 255, 0]) * 0.5).astype(np.uint8)
        cv2.imwrite(str(args.out / f"{Path(name).stem}-overlay.jpg"), overlay)
    print(json.dumps({key: metrics[key] for key in ("training_seconds", "best_epoch", "selected_validation_iou", "selected_threshold", "test_mean_iou", "test_mean_precision", "test_mean_recall")}, indent=2))


if __name__ == "__main__":
    main()
