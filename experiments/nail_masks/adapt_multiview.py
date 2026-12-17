"""Small, subject-separated multi-view adaptation experiment.

Keep the original CC0 training split in the mix while adding manually labeled
PALM positives and empty-mask fingertip negatives. This is research code, not
the live browser model. The PALM test subject is never loaded here.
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
from torch.utils.data import ConcatDataset, DataLoader, Dataset

from train_eval import NailCrops, SEED, load_instances, split_names
from train_mobilenet import MobileNailNet, loss_fn, probabilities, evaluate


class PalmCrops(Dataset):
    def __init__(self, root: Path, labels: list[dict], repeat: int = 1):
        self.items = labels * repeat
        self.images = {}
        for item in labels:
            image = cv2.imread(str(root / item["crop"]))
            if image is None:
                raise FileNotFoundError(root / item["crop"])
            mask = np.zeros(image.shape[:2], np.uint8)
            if item["polygon"]:
                cv2.fillPoly(mask, [np.asarray(item["polygon"], np.int32)], 1)
            self.images[item["crop"]] = (cv2.resize(image, (128, 128), interpolation=cv2.INTER_AREA), cv2.resize(mask, (128, 128), interpolation=cv2.INTER_NEAREST))

    def __len__(self):
        return len(self.items)

    def __getitem__(self, index):
        image, mask = self.images[self.items[index]["crop"]]
        image, mask = image.copy(), mask.copy()
        turns = random.randrange(4)
        image, mask = np.rot90(image, turns), np.rot90(mask, turns)
        if random.random() < 0.5:
            image, mask = np.fliplr(image), np.fliplr(mask)
        image = np.clip(image.astype(np.float32) * random.uniform(0.8, 1.2) + random.uniform(-15, 15), 0, 255).astype(np.uint8)
        rgb = cv2.cvtColor(np.ascontiguousarray(image), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(np.ascontiguousarray(rgb.transpose(2, 0, 1))).float() / 255
        y = torch.from_numpy(np.ascontiguousarray(mask[None])).float()
        return x, y


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cc0", type=Path, required=True)
    parser.add_argument("--palm-crops", type=Path, required=True)
    parser.add_argument("--labels", type=Path, default=Path(__file__).with_name("manual_adaptation_v1.json"))
    parser.add_argument("--base-model", type=Path, default=Path(__file__).parent / "results" / "mobilenet_nail.pt")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--repeat", type=int, default=10)
    parser.add_argument("--extra-labels", type=Path, help="Additional subject-separated human labels")
    parser.add_argument("--extra-crops", type=Path, help="Crop root for --extra-labels")
    parser.add_argument("--empty-bce-weight", type=float, default=1.0, help="BCE weight for empty PALM masks")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    all_cc0 = load_instances(args.cc0)
    split = split_names(all_cc0)
    cc0_train = [item for item in all_cc0 if item.name in split["train"]]
    cc0_val = [item for item in all_cc0 if item.name in split["val"]]
    palm_labels = json.loads(args.labels.read_text())
    # Fail closed if a training item shares the held-out subject prefix.
    train_subjects = {item["crop"].split("-")[0] for item in palm_labels["train"]}
    test_subjects = {item["crop"].split("-")[0] for item in palm_labels["test"]}
    if train_subjects & test_subjects:
        raise ValueError("PALM train and test subjects overlap")
    if args.empty_bce_weight < 1:
        raise ValueError("--empty-bce-weight must be at least 1")
    datasets = [NailCrops(cc0_train, augment=True), PalmCrops(args.palm_crops, palm_labels["train"], args.repeat)]
    extra_subjects = set()
    extra_train = []
    if args.extra_labels:
        if not args.extra_crops:
            raise ValueError("--extra-crops is required with --extra-labels")
        extra = json.loads(args.extra_labels.read_text())
        extra_train = [item for item in extra["train"] if item.get("visibility") != "uncertain"]
        extra_subjects = {item["crop"].split("-")[0] for item in extra_train}
        reserved = {item["crop"].split("-")[0] for key in ("validation", "test") for item in extra[key]}
        if (train_subjects | extra_subjects) & (test_subjects | reserved):
            raise ValueError("PALM train and reserved subjects overlap")
        datasets.append(PalmCrops(args.extra_crops, extra_train, args.repeat))
    dataset = ConcatDataset(datasets)
    loader = DataLoader(dataset, batch_size=12, shuffle=True)
    model = MobileNailNet()
    model.load_state_dict(torch.load(args.base_model, map_location="cpu", weights_only=True))
    optimizer = torch.optim.AdamW([
        {"params": model.encoder.parameters(), "lr": 0.00001},
        {"params": list(model.center.parameters()) + list(model.d8.parameters()) + list(model.d16.parameters()) + list(model.d32.parameters()) + list(model.d64.parameters()) + list(model.d128.parameters()) + list(model.out.parameters()), "lr": 0.0001},
    ], weight_decay=0.01)
    history = []
    start = time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        total = 0.0
        for x, y in loader:
            optimizer.zero_grad()
            logits = model(x)
            if args.empty_bce_weight == 1:
                loss = loss_fn(logits, y)
            else:
                # Preserve the original Dice term while increasing the cost of
                # false paint on explicitly empty fingertip crops.
                bce_per_item = nn.functional.binary_cross_entropy_with_logits(logits, y, reduction="none").mean((1, 2, 3))
                weights = torch.where(y.sum((1, 2, 3)) == 0, args.empty_bce_weight, 1.0)
                p = torch.sigmoid(logits)
                intersection = (p * y).sum((2, 3))
                dice = 1 - ((2 * intersection + 1) / (p.sum((2, 3)) + y.sum((2, 3)) + 1)).mean()
                loss = 0.5 * (bce_per_item * weights).mean() + dice
            loss.backward()
            optimizer.step()
            total += float(loss.detach()) * len(x)
        cc0_val_iou = float(np.mean(evaluate(probabilities(model, cc0_val), 0.3, True)))
        history.append({"epoch": epoch + 1, "train_loss": total / len(dataset), "cc0_val_iou": cc0_val_iou})
        print(f"epoch {epoch + 1}/{args.epochs}: loss {history[-1]['train_loss']:.4f}, CC0 val IoU {cc0_val_iou:.3f}", flush=True)
    torch.save(model.state_dict(), args.out / "mobilenet_nail_multiview.pt")
    (args.out / "train_metrics.json").write_text(json.dumps({"train_subjects": sorted(train_subjects | extra_subjects), "heldout_subjects": sorted(test_subjects), "cc0_train_instances": len(cc0_train), "palm_train_examples": len(palm_labels["train"]) + len(extra_train), "extra_train_examples": len(extra_train), "empty_bce_weight": args.empty_bce_weight, "palm_repeat": args.repeat, "epochs": args.epochs, "training_seconds": round(time.monotonic() - start, 1), "history": history}, indent=2))


if __name__ == "__main__":
    main()
