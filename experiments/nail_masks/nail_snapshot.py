"""Two-pass, accuracy-first nail masks for a single still photo.

Pass 1 finds nails in the whole photo. Pass 2 re-runs the same model on a
zoomed square around each nail (plus its mirror image) and averages the soft
masks, so the outline is drawn from many more pixels than pass 1 had.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO
from ultralytics.models.yolo.segment import SegmentationPredictor
from ultralytics.utils import ops


class SoftMaskPredictor(SegmentationPredictor):
    """Ultralytics only returns masks cut at 0.5; also keep the probabilities."""

    def construct_result(self, pred, img, orig_img, img_path, proto):
        coefficients = pred[:, 6:].clone()
        result = super().construct_result(pred.clone(), img, orig_img, img_path, proto)
        soft = []
        if len(pred):
            boxes = ops.scale_boxes(img.shape[2:], pred[:, :4].clone(), orig_img.shape)
            channels, height, width = proto.shape
            logits = (coefficients @ proto.float().view(channels, -1)).view(-1, height, width)
            for logit, box, score in zip(logits, boxes, pred[:, 4]):
                full = ops.scale_masks(logit[None, None], orig_img.shape[:2])[0, 0].sigmoid()
                soft.append(Nail.from_full(full.cpu().numpy(), box.cpu().numpy(), float(score)))
        result.nails = soft
        return result


@dataclass
class Nail:
    box: np.ndarray  # x1, y1, x2, y2 in photo pixels
    score: float
    origin: tuple[int, int]  # x, y of `prob` inside the photo
    prob: np.ndarray  # float32 nail probability
    refined: bool = False

    @classmethod
    def from_full(cls, full: np.ndarray, box: np.ndarray, score: float) -> "Nail":
        height, width = full.shape
        x1, y1 = max(0, int(np.ceil(box[0]))), max(0, int(np.ceil(box[1])))
        x2, y2 = min(width, int(np.ceil(box[2]))), min(height, int(np.ceil(box[3])))
        return cls(box.copy(), score, (x1, y1), full[y1:max(y2, y1), x1:max(x2, x1)].astype(np.float32).copy())


def box_iou(a: np.ndarray, b: np.ndarray) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    overlap = w * h
    return float(overlap / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - overlap))


def box_area(box: np.ndarray) -> float:
    return float((box[2] - box[0]) * (box[3] - box[1]))


def contained(a: np.ndarray, b: np.ndarray) -> float:
    """Share of the smaller box that lies inside the other."""
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return float(w * h / max(1e-6, min(box_area(a), box_area(b)))) if w > 0 and h > 0 else 0.0


class SnapshotSegmenter:
    def __init__(self, model_path: str, device: str):
        self.model = YOLO(model_path, task="segment")
        self.device = device
        self.name = Path(model_path).name

    def run_many(self, images: list[np.ndarray], imgsz: int, conf: float) -> list[list[Nail]]:
        return [r.nails for r in self.model.predict(images, imgsz=imgsz, conf=conf, retina_masks=True, device=self.device,
                                                    verbose=False, predictor=SoftMaskPredictor)]

    def run(self, image: np.ndarray, imgsz: int, conf: float) -> list[Nail]:
        return self.run_many([image], imgsz, conf)[0]

    def find(self, image: np.ndarray, sizes: tuple[int, ...], conf: float) -> list[Nail]:
        """Pass 1, optionally at several scales, keeping the best copy of each nail."""
        found = sorted((n for s in sizes for n in self.run(image, s, conf)), key=lambda n: -n.score)
        kept: list[Nail] = []
        for nail in found:
            rivals = [k for k in kept if box_iou(nail.box, k.box) >= 0.45 or contained(nail.box, k.box) > 0.7]
            if not rivals:
                kept.append(nail)
            elif len(rivals) == 1 and nail.score > 0.5 and box_area(nail.box) > 2 * box_area(rivals[0].box):
                # The high-resolution pass sometimes reports a decoration on a big nail as a nail.
                kept[next(i for i, k in enumerate(kept) if k is rivals[0])] = nail
        return kept

    def refine(self, image: np.ndarray, nail: Nail, zooms: tuple[float, ...], imgsz: int, conf: float,
               angles: tuple[float, ...] = (0.0,)) -> Nail | None:
        """Pass 2 averaged over zoom levels, rotations and mirror images.

        `score` becomes the mean confidence over all views, counting misses as 0,
        so a detection only some close-ups agree with ends up with a low score.
        """
        x1, y1, x2, y2 = nail.box
        center = np.array([(x1 + x2) / 2, (y1 + y2) / 2])
        longest = max(x2 - x1, y2 - y1)
        height, width = image.shape[:2]
        half = max(12.0, longest * 1.5)
        left, top = max(0, int(center[0] - half)), max(0, int(center[1] - half))
        right, bottom = min(width, int(center[0] + half) + 1), min(height, int(center[1] + half) + 1)
        total = np.zeros((bottom - top, right - left), np.float32)
        corners = np.array([[x1, y1], [x2, y1], [x2, y2], [x1, y2]])
        scores, count, views = [], 0, []
        for zoom in zooms:
            side = max(16.0, zoom * longest)
            scale = imgsz / side
            source, shrink = image, 1.0
            if scale < 1:  # shrink first so the warp below does not alias
                shrink = scale
                source = cv2.resize(image, None, fx=shrink, fy=shrink, interpolation=cv2.INTER_AREA)
            for angle in angles:
                for mirror in (1.0, -1.0):
                    cos, sin = np.cos(np.radians(angle)) * scale, np.sin(np.radians(angle)) * scale
                    linear = np.array([[mirror, 0], [0, 1]]) @ np.array([[cos, -sin], [sin, cos]])
                    matrix = np.column_stack((linear, imgsz / 2 - linear @ center))
                    view = cv2.warpAffine(source, np.column_stack((linear / shrink, matrix[:, 2])), (imgsz, imgsz),
                                          flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
                    moved = corners @ linear.T + matrix[:, 2]
                    wanted = np.concatenate((moved.min(0), moved.max(0)))
                    views.append((view, matrix, scale, wanted))
        for (_, matrix, scale, wanted), detections in zip(views, self.run_many([v[0] for v in views], imgsz, conf)):
            overlap, best = max(((box_iou(n.box, wanted), n) for n in detections),
                                key=lambda c: c[0], default=(0.0, None))
            if best is None or overlap < 0.3:
                scores.append(0.0)
                continue
            full = np.zeros((imgsz, imgsz), np.float32)
            ox, oy = best.origin
            full[oy:oy + best.prob.shape[0], ox:ox + best.prob.shape[1]] = best.prob
            back = matrix.copy()
            back[:, 2] += matrix[:, :2] @ np.array([left, top])
            if scale > 1:  # average rather than skip pixels when shrinking back
                full = cv2.GaussianBlur(full, (0, 0), max(0.01, 0.3 * scale))
            total += cv2.warpAffine(full, back, (total.shape[1], total.shape[0]),
                                    flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
            scores.append(best.score)
            count += 1
        if not count:
            return None
        prob = total / count
        ys, xs = np.nonzero(prob > 0.5)
        box = nail.box if not len(xs) else np.array([xs.min() + left, ys.min() + top, xs.max() + left + 1, ys.max() + top + 1], float)
        return Nail(box, float(np.mean(scores)), (left, top), prob, refined=True)


def union_probability(nails: list[Nail], shape: tuple[int, int]) -> np.ndarray:
    canvas = np.zeros(shape, np.float32)
    for nail in nails:
        x, y = nail.origin
        h, w = nail.prob.shape
        canvas[y:y + h, x:x + w] = np.maximum(canvas[y:y + h, x:x + w], nail.prob)
    return canvas


# Chosen on validation photos by eval_snapshot.py.
SNAPSHOT = {"sizes": (640, 1280), "conf": 0.25, "zooms": (3.0, 4.5, 6.0), "angles": (-15.0, 0.0, 15.0),
            "imgsz": 416, "threshold": 0.5}


def snapshot(segmenter: SnapshotSegmenter, photo: np.ndarray) -> list[Nail]:
    found = segmenter.find(photo, SNAPSHOT["sizes"], SNAPSHOT["conf"])
    return [segmenter.refine(photo, n, SNAPSHOT["zooms"], SNAPSHOT["imgsz"], 0.1, SNAPSHOT["angles"]) or n for n in found]
