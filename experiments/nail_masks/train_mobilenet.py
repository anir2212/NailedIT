"""Fine-tune an official ImageNet MobileNetV3 Small encoder for nail masks.

Same image-level split and crop protocol as train_eval.py. Select checkpoint,
threshold, and connected-component cleanup using validation only. The held-out
test split is evaluated once after selection.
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
from torch import nn
from torch.utils.data import DataLoader
from torchvision.models import mobilenet_v3_small

from train_eval import NailCrops, SEED, load_instances, scores, split_names


class ConvBlock(nn.Sequential):
    def __init__(self, channels_in: int, channels_out: int):
        super().__init__(
            nn.Conv2d(channels_in, channels_out, 3, padding=1, bias=False),
            nn.GroupNorm(4, channels_out),
            nn.ReLU(inplace=True),
            nn.Conv2d(channels_out, channels_out, 3, padding=1, bias=False),
            nn.GroupNorm(4, channels_out),
            nn.ReLU(inplace=True),
        )


class MobileNailNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = mobilenet_v3_small(weights=None).features
        self.center = ConvBlock(96, 96)
        self.d8 = ConvBlock(96 + 48, 64)
        self.d16 = ConvBlock(64 + 24, 48)
        self.d32 = ConvBlock(48 + 16, 32)
        self.d64 = ConvBlock(32 + 16, 24)
        self.d128 = ConvBlock(24, 16)
        self.out = nn.Conv2d(16, 1, 1)
        self.register_buffer("mean", torch.tensor([0.485, 0.456, 0.406])[None, :, None, None])
        self.register_buffer("std", torch.tensor([0.229, 0.224, 0.225])[None, :, None, None])

    def load_pretrained_encoder(self, path: Path):
        # Official PyTorch state dictionary; weights_only disallows pickle objects.
        full = mobilenet_v3_small(weights=None)
        full.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
        self.encoder.load_state_dict(full.features.state_dict())

    @staticmethod
    def up(x: torch.Tensor, skip: torch.Tensor) -> torch.Tensor:
        return torch.cat((nn.functional.interpolate(x, size=skip.shape[-2:], mode="bilinear", align_corners=False), skip), dim=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = (x - self.mean) / self.std
        skips = {}
        for i, layer in enumerate(self.encoder):
            x = layer(x)
            if i in (0, 1, 3, 8, 11):
                skips[i] = x
            if i == 11:
                break
        x = self.center(x)
        x = self.d8(self.up(x, skips[8]))
        x = self.d16(self.up(x, skips[3]))
        x = self.d32(self.up(x, skips[1]))
        x = self.d64(self.up(x, skips[0]))
        x = self.d128(nn.functional.interpolate(x, scale_factor=2, mode="bilinear", align_corners=False))
        return self.out(x)


def loss_fn(logits: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
    bce = nn.functional.binary_cross_entropy_with_logits(logits, target)
    p = torch.sigmoid(logits)
    intersection = (p * target).sum((2, 3))
    dice = 1 - ((2 * intersection + 1) / (p.sum((2, 3)) + target.sum((2, 3)) + 1)).mean()
    return 0.5 * bce + dice


@torch.inference_mode()
def probabilities(model: nn.Module, items: list) -> list[tuple[np.ndarray, np.ndarray]]:
    model.eval()
    pairs = []
    for x, y in DataLoader(NailCrops(items, augment=False), batch_size=12):
        p = torch.sigmoid(model(x)).cpu().numpy()
        for a, b in zip(p, y.numpy()):
            pairs.append((a[0], b[0]))
    return pairs


def clean_component(mask: np.ndarray) -> np.ndarray:
    # One crop targets one nail. Retain the foreground component nearest its centre.
    count, ids, stats, centers = cv2.connectedComponentsWithStats(mask.astype(np.uint8), 8)
    if count <= 1:
        return mask
    candidates = [i for i in range(1, count) if stats[i, cv2.CC_STAT_AREA] >= 10]
    if not candidates:
        return np.zeros_like(mask)
    target = min(candidates, key=lambda i: np.linalg.norm(centers[i] - np.array([mask.shape[1] / 2, mask.shape[0] / 2])) / 30 - 0.01 * np.sqrt(stats[i, cv2.CC_STAT_AREA]))
    return (ids == target).astype(np.uint8)


def evaluate(pairs: list[tuple[np.ndarray, np.ndarray]], threshold: float, cleanup: bool) -> list[float]:
    values = []
    for p, gt in pairs:
        pred = (p > threshold).astype(np.uint8)
        if cleanup:
            pred = clean_component(pred)
        values.append(scores(pred, gt)["iou"])
    return values


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=24)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    instances = load_instances(args.data)
    split = split_names(instances)
    items = {key: [item for item in instances if item.name in names] for key, names in split.items()}
    model = MobileNailNet()
    model.load_pretrained_encoder(args.weights)
    optimizer = torch.optim.AdamW([
        {"params": model.encoder.parameters(), "lr": 0.00008},
        {"params": list(model.center.parameters()) + list(model.d8.parameters()) + list(model.d16.parameters()) + list(model.d32.parameters()) + list(model.d64.parameters()) + list(model.d128.parameters()) + list(model.out.parameters()), "lr": 0.001},
    ], weight_decay=0.01)
    loader = DataLoader(NailCrops(items["train"], augment=True), batch_size=12, shuffle=True)
    best = -1.0
    best_epoch = 0
    history = []
    start = time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        total = 0.0
        for x, y in loader:
            optimizer.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            optimizer.step()
            total += float(loss.detach()) * len(x)
        val_pairs = probabilities(model, items["val"])
        val_iou = float(np.mean(evaluate(val_pairs, 0.5, False)))
        history.append({"epoch": epoch + 1, "train_loss": total / len(items["train"]), "val_iou_0_5": val_iou})
        print(f"epoch {epoch + 1}/{args.epochs}: loss {history[-1]['train_loss']:.4f}, val IoU {val_iou:.3f}", flush=True)
        if val_iou > best:
            best = val_iou
            best_epoch = epoch + 1
            torch.save(model.state_dict(), args.out / "mobilenet_nail.pt")
    model.load_state_dict(torch.load(args.out / "mobilenet_nail.pt", weights_only=True))
    val_pairs = probabilities(model, items["val"])
    choices = []
    for threshold in (0.3, 0.4, 0.5, 0.6, 0.7):
        for cleanup in (False, True):
            choices.append((float(np.mean(evaluate(val_pairs, threshold, cleanup))), threshold, cleanup))
    val_selected, threshold, cleanup = max(choices)
    test_pairs = probabilities(model, items["test"])
    test_iou = evaluate(test_pairs, threshold, cleanup)
    metrics = {
        "dataset": "vpapenko/nails-segmentation-dataset, CC0",
        "caveat": "Annotation-derived nail locations and approximate sizes; conditional segmentation only. Split by image, subjects unknown.",
        "encoder": "official torchvision MobileNetV3 Small ImageNet weights 047dcff4",
        "seed": SEED,
        "images": {key: len(value) for key, value in split.items()},
        "instances": {key: len(value) for key, value in items.items()},
        "epochs": args.epochs,
        "best_epoch": best_epoch,
        "training_seconds": round(time.monotonic() - start, 1),
        "best_validation_iou_at_0_5": best,
        "selected_validation_iou": val_selected,
        "selected_threshold": threshold,
        "selected_cleanup": cleanup,
        "test_mean_iou": float(np.mean(test_iou)),
        "test_median_iou": float(np.median(test_iou)),
        "history": history,
    }
    (args.out / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps({key: metrics[key] for key in ("training_seconds", "best_epoch", "best_validation_iou_at_0_5", "selected_validation_iou", "selected_threshold", "selected_cleanup", "test_mean_iou", "test_median_iou")}, indent=2))


if __name__ == "__main__":
    main()
