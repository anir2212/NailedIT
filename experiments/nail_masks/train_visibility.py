"""Fit a visible-nail gate on frozen features with subject-group splits."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import cv2
import numpy as np
import torch

from train_mobilenet import MobileNailNet


def rows(old_labels: Path, new_labels: Path, old_crops: Path, new_crops: Path) -> dict[str, list[tuple[dict, Path]]]:
    old = json.loads(old_labels.read_text())
    new = json.loads(new_labels.read_text())
    return {
        "train": [(item, old_crops) for item in old["train"]] + [(item, new_crops) for item in new["train"] if item["visibility"] != "uncertain"],
        "validation": [(item, new_crops) for item in new["validation"] if item["visibility"] != "uncertain"],
        "test": [(item, new_crops) for item in new["test"] if item["visibility"] != "uncertain"],
    }


@torch.inference_mode()
def features(model: MobileNailNet, items: list[tuple[dict, Path]]) -> tuple[torch.Tensor, torch.Tensor]:
    xs = []
    ys = []
    for item, root in items:
        image = cv2.imread(str(root / item["crop"]))
        if image is None:
            raise FileNotFoundError(root / item["crop"])
        rgb = cv2.cvtColor(cv2.resize(image, (128, 128), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(rgb.transpose(2, 0, 1).copy()).float()[None] / 255
        z = (x - model.mean) / model.std
        for layer in list(model.encoder)[:12]:
            z = layer(z)
        pooled = z.mean((2, 3))[0]
        xs.append(pooled)
        ys.append(float(bool(item["polygon"])))
    return torch.stack(xs), torch.tensor(ys)


def fit_gate(x: torch.Tensor, y: torch.Tensor) -> torch.nn.Module:
    x, y = x.clone(), y.clone()
    torch.manual_seed(20261215)
    gate = torch.nn.Linear(x.shape[1], 1)
    optimizer = torch.optim.AdamW(gate.parameters(), lr=0.02, weight_decay=0.1)
    for _ in range(300):
        optimizer.zero_grad()
        logits = gate(x).flatten()
        loss = torch.nn.functional.binary_cross_entropy_with_logits(logits, y) + 0.01 * gate.weight.square().sum()
        loss.backward()
        optimizer.step()
    return gate.eval()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--old-crops", type=Path, required=True)
    parser.add_argument("--new-crops", type=Path, required=True)
    parser.add_argument("--old-labels", type=Path, default=Path(__file__).with_name("manual_adaptation_v2.json"))
    parser.add_argument("--new-labels", type=Path, default=Path(__file__).with_name("recovery_manual_labels.json"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    all_rows = rows(args.old_labels, args.new_labels, args.old_crops, args.new_crops)
    model = MobileNailNet().eval()
    model.load_state_dict(torch.load(args.model, map_location="cpu", weights_only=True))
    t0 = time.monotonic()
    raw = {split: features(model, all_rows[split]) for split in ("train", "validation")}
    mean = raw["train"][0].mean(0)
    std = raw["train"][0].std(0).clamp_min(0.05)
    norm = {split: ((x - mean) / std, y) for split, (x, y) in raw.items()}
    gate = fit_gate(*norm["train"])
    with torch.inference_mode():
        probs = {split: torch.sigmoid(gate(x)).flatten().numpy() for split, (x, _) in norm.items()}
    # The product cost favors an empty mask over painting a hidden fingertip.
    # Select only on the reserved validation subject; never inspect test here.
    val_y = norm["validation"][1].numpy().astype(bool)
    choices = []
    for threshold in np.arange(0.1, 1.0, 0.05):
        predicted = probs["validation"] >= threshold
        fp = int(np.count_nonzero(predicted & ~val_y))
        fn = int(np.count_nonzero(~predicted & val_y))
        choices.append((3 * fp + fn, fn, fp, float(threshold)))
    _, _, _, threshold = min(choices)
    # Open the held-out subject only after training and threshold selection.
    test_x, test_y = features(model, all_rows["test"])
    norm["test"] = ((test_x - mean) / std, test_y)
    with torch.inference_mode():
        probs["test"] = torch.sigmoid(gate(norm["test"][0])).flatten().numpy()
    torch.save({"weight": gate.weight.detach(), "bias": gate.bias.detach(), "mean": mean, "std": std, "threshold": threshold}, args.out / "visibility_gate.pt")
    report = {"model": str(args.model), "train_subjects": sorted({item["crop"].split("-")[0] for item, _ in all_rows["train"]}), "validation_subjects": sorted({item["crop"].split("-")[0] for item, _ in all_rows["validation"]}), "test_subjects": sorted({item["crop"].split("-")[0] for item, _ in all_rows["test"]}), "train_count": len(all_rows["train"]), "validation_count": len(all_rows["validation"]), "selected_threshold": threshold, "validation_cost": min(choices)[0], "seconds": round(time.monotonic() - t0, 2), "rows": {}}
    for split in ("train", "validation", "test"):
        y = norm[split][1].numpy().astype(bool)
        p = probs[split]
        report["rows"][split] = [{"crop": item["crop"], "truth_visible": bool(target), "visible_probability": round(float(prob), 5), "gate_visible": bool(prob >= threshold)} for (item, _), target, prob in zip(all_rows[split], y, p)]
    (args.out / "gate_metrics.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: report[k] for k in ("train_count", "validation_count", "selected_threshold", "validation_cost", "seconds")}, indent=2))


if __name__ == "__main__":
    main()
