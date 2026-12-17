# Nail-mask research benchmark (15 December 2026)

## Question and decision

Can a non-generative nail segmenter improve on the landmark + GrabCut baseline, especially when a thumb or another finger is seen edge-on? **On ordinary public nail crops, yes. On the user's side-view thumb, no.** Do not deploy either learned model yet.

## Public labeled baseline

The [CC0 nail segmentation dataset](https://github.com/vpapenko/nails-segmentation-dataset) has 52 paired photos and binary masks. With seed `20261215`, the image-level split is 34 train, 8 validation, and 10 test photos, containing 196, 40, and 52 usable nail instances. People may recur across files; identities are unavailable. Crop locations and approximate sizes derive from the annotation, so crop scores test **segmentation given a good location**, not detection. All crop methods receive the same location.

| 52 held-out nail crops at 128×128 | Mean IoU | Mean precision | Mean per-nail boundary p95 (crop pixels) |
|---|---:|---:|---:|
| Small U-Net trained from scratch | 0.694 | — | — |
| Seeded Python GrabCut | 0.773 | 0.805 | 7.64 |
| Pretrained MobileNetV3 Small + decoder | **0.845** | **0.900** | **4.55** |

The MobileNet model wins 36/52 individual nails and 9/10 image-level averages against GrabCut. The mean gain across source images is 0.069 IoU, with a 95% image-level bootstrap interval of roughly 0.016–0.122. Its worst test nail is only 0.400 IoU. `audit_crop.py` and `results/mobile_crop_audit.json` contain per-nail results. The Python GrabCut approximation is not identical to browser OpenCV.js.

`full_eval.py` uses the official MediaPipe landmarker, a Python port of the app geometry, and the same 10 whole test images at up to 640 px width. A hand is detected in 4/10; the back-of-hand gate produces nail priors in 3/10.

| Full-image pipeline, 10 test photos | Mean union IoU |
|---|---:|
| Landmark ellipse | 0.148 |
| Landmark + seeded GrabCut | 0.150 |
| Landmark + MobileNet crop | 0.216 |
| Direct full-frame MobileNet at 320×320 | **0.693** |

The direct model removes the MediaPipe localization bottleneck on these photos but loses nail detail at 320 px and fails on the user's external camera frame. These results are from only 10 test images; do not read them as a real-world accuracy estimate.

## Side-angle audit

Visual review of all 52 labeled photos found moderately oblique fingers (for example `d6358550`, `d6303a64`, `edff1324`, `41d83dbb`) but no convincing set of edge-on fingers where only a nail sliver is visible. Most labeled nails occupy a broad area. Several oblique photos are in training or validation, so reporting a held-out side-angle score from this set would be misleading. Rotating a 2D image in-plane cannot simulate a finger turning edge-on.

The user's exported 640×360 camera sample is an external qualitative test. The GrabCut and MobileNet crop outputs both paint too much skin on the thumb. The direct full-frame model paints still more skin near the thumb and wrist. That failure outweighs the higher public benchmark numbers for the intended AR use. User frames are analyzed locally and excluded from this repository.

An additional qualitative pass ran the direct model on eight synchronized HanCo sample views of one pose. It painted large areas of fingers, palm, watch, and background. The views are 224×224, so this is an out-of-distribution failure check rather than a pixel-accurate nail benchmark. The eight frames are the same hand and pose, not eight independent test subjects.

Seven synchronized 2448×2048 photos of one PALM hand pose were also inspected (`data/000001-10.jpg` through `data/000001-16.jpg` in the Voxel51 sample). They include palm-facing, edge-on, oblique, and dorsal views of the same hand. The direct model predicts small fingertip patches even in palm/edge-on views and a patch off the hand in one oblique view. This is a useful high-resolution annotation target, but still has no nail labels, so no IoU is reported. A view-group split is essential: putting different cameras from the same pose in train and test would leak the scene and hand.

### Candidate image sources

| Source | What it offers | Current status |
|---|---|---|
| [HanCo](https://lmb.informatik.uni-freiburg.de/resources/datasets/HanCo.en.html) | Eight synchronized real views; sample reviewed by extracting eight frames without downloading the full 60 MB ZIP | Side views confirmed, but released RGB is 224×224 and nails are only a few pixels. Useful mainly for absent-nail negatives, not precise edges. Research-only terms. |
| [HGM-4](https://data.mendeley.com/datasets/jzy8zngkbg/2) | 4,160 RGB images, four camera positions, 1280×700, CC BY 4.0 | Next high-resolution multi-view source to inspect and label. 218 MB archive; five people and background removal, so use alongside natural camera frames. No nail masks. The file metadata is public, but direct download hit a Cloudflare challenge here. |
| [Roboflow fingernail instance masks](https://universe.roboflow.com/fingernail/fingernail_detetction/dataset/3) | 3,073 labeled images, listed Public Domain | Promising additional labeled source; download route required sign-in / returned HTTP 403 here. Angle mix unverified. |
| [PALM](https://github.com/facebookresearch/PALM) | 90k high-resolution photos from seven views and many people | Strong later source, but registration required and license is noncommercial. |
| [Voxel51 PALM sample](https://huggingface.co/datasets/Voxel51/PALM) | Individual 2448×2048 JPEGs from seven synchronized views are directly downloadable | Seven views of one pose inspected and locally tested. Strong candidate for precise side-angle labels; the sample card describes 1,000 samples. Nail masks still need manual annotation. |

## Label and evaluation protocol

Use the local `/lab/nail-annotator.html` page to label the visible nail plate for each finger. It opens a photo or `/lab/masks` sample JSON and exports a self-contained annotation JSON. Each finger has a `front`, `oblique`, or `edge` view tag; `visible`, `partial`, `none`, or `uncertain` visibility; and a polygon only for visible nail pixels. An empty mask for a completely hidden plate is essential: the current crop model trains only on positive nail crops, so it has never learned to reject a fingertip with no nail visible.

Collect independent people and scenes across training and test. Hold out entire people or recording sessions, not random frames from the same video. Review each candidate image at 1:1 scale before labeling; if the plate edge cannot be distinguished, tag it `uncertain` and exclude it from pixel IoU. Do not use HanCo's tiny nail pixels to pretend we have precise edge labels. Aim for at least 30–50 labeled fingers in each of broad, oblique, edge, and absent categories before interpreting angle-specific scores. Report per-angle IoU, precision, recall, false-painted area for `none`, and live latency. Optimize for precision on edge-on nails: a missing tiny design is preferable to a large patch of paint on skin.

Train a nail-specific locator/segmenter with explicit empty-mask examples and a per-finger visibility output. The hand landmarker can associate detected nail instances with fingers and stabilize them across frames, but cannot define the nail boundary. Select thresholds and any visibility rejection gate on validation only; compare once on held-out side views and the external laptop captures. No generative model is involved.

## Reproduce completed experiments

Checkpoints and metric JSON are in `results/`. Public dataset and user camera frames are not in git. Install `torch`, `torchvision`, `numpy`, `opencv-python-headless`, and `mediapipe`; obtain the [official hand landmarker](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task). Use the official [MobileNetV3 Small ImageNet weights](https://download.pytorch.org/models/mobilenet_v3_small-047dcff4.pth). Then:

```sh
python3 experiments/nail_masks/train_eval.py --data /path/to/cc0-data --out /tmp/nail-scratch --epochs 20
python3 experiments/nail_masks/train_mobilenet.py --data /path/to/cc0-data --weights /path/to/mobilenet_v3_small-047dcff4.pth --out /tmp/nail-mobile --epochs 24
python3 experiments/nail_masks/audit_crop.py --data /path/to/cc0-data --model /tmp/nail-mobile/mobilenet_nail.pt --threshold 0.3 --out /tmp/nail-audit
python3 experiments/nail_masks/full_eval.py --data /path/to/cc0-data --model /tmp/nail-mobile/mobilenet_nail.pt --train-metrics /tmp/nail-mobile/metrics.json --hand-model /path/to/hand_landmarker.task --out /tmp/nail-mobile-landmarks --architecture mobilenet --threshold 0.3 --cleanup
python3 experiments/nail_masks/train_fullframe.py --data /path/to/cc0-data --crop-checkpoint /tmp/nail-mobile/mobilenet_nail.pt --out /tmp/nail-fullframe --epochs 20
```

The trained checkpoints remain research artifacts and are not wired into `/try-on`.

## Multi-view hand-label experiment (15 December 2026)

I manually traced nail plates on PALM fingertip crops from subjects `0041` and `0055`, including oblique/partial plates and three crops with **no visible plate**. The first labels and examples are in `manual_adaptation_v1.json` and `examples/hand_traced_masks.png`. After the first adaptation suppressed a held-out edge nail, I added four more positive oblique/edge labels in `manual_adaptation_v2.json`. The input photos and crops remain outside this repository. `prepare_palm_crops.py` reproduces the 256×256 MediaPipe-centered crops from the original 2448×2048 photos.

`adapt_multiview.py` starts from the public-dataset MobileNet crop checkpoint, mixes the original public training split with the hand-labeled PALM crops (10 repeats per PALM item), and trains for a fixed eight epochs. Its original public test split is not used in training. The `0117` PALM subject was examined after the first run, so its second-run scores are **exploratory**. PALM subject `0263` and its seven manual labels (`manual_fresh_test_v1.json`) were reserved before inspecting either model's predictions there. All seven views belong to **one hand and pose**, so these are a diagnostic check, not seven independent samples. Polygons are first-pass human labels and edge uncertainty can affect IoU.

| Frozen model | Public 52-crop mean IoU | Fresh `0263` visible-nail mean IoU (5 crops) | Fresh partial-edge nail IoU (1 crop) | Fresh no-nail false paint (2 crops, mean 128×128 pixels) |
|---|---:|---:|---:|---:|
| Original MobileNet | 0.845 | 0.583 | 0.016 | 1,282 |
| First adaptation, 7 positive + 3 absent PALM labels | 0.857 | 0.556 | 0.000 | 117 |
| Second adaptation, 11 positive + 3 absent PALM labels | 0.849 | 0.600 | 0.274 | 625 |

For the earlier `0117` subject, the second model improved its two positive crops from 0.405 to 0.623 mean IoU, and the partial-edge crop from 0.346 to 0.626. It still painted an average 803 pixels on three no-nail crops, versus 1,829 for the original model. These findings show the data mix can move the precision/recall tradeoff, but the partial-edge and absent-nail cases remain unreliable. On the user's private 640×360 laptop sample, the second model still paints far too much skin on the side-view thumb. **Do not deploy it for AR yet.** The private camera frame and comparison outputs remain outside the repository.

`examples/multiview_failure_cases.png` shows the fresh subject's partial-edge nail and two nail-absent fingertip pads. Green is the hand label, red is the model prediction. The partial-edge prediction remains offset onto skin even after adaptation.

The next experiment needs many more independently sourced people and scenes, with at least 30–50 labeled examples in each angle/visibility group and an untouched subject/session test set. Include a visibility decision that can output an empty mask and a separate nail boundary model for visible plates. Measure false-painted area as well as IoU, then check live latency and temporal stability on the laptop. The existing ten positive/negative PALM training crops are far too few to establish generalization. No generative model is used.

Reproduce the adaptation and external crop audit with the public-dataset checkpoint and locally downloaded PALM crops:

```sh
python3 experiments/nail_masks/prepare_palm_crops.py --images /path/to/palm-jpegs --hand-model /path/to/hand_landmarker.task --out /path/to/palm-crops
python3 experiments/nail_masks/adapt_multiview.py --cc0 /path/to/cc0-data --palm-crops /path/to/palm-crops --labels experiments/nail_masks/manual_adaptation_v2.json --out /tmp/nail-multiview --epochs 8 --repeat 10
python3 experiments/nail_masks/evaluate_manual.py --crops /path/to/palm-0263-crops --labels experiments/nail_masks/manual_fresh_test_v1.json --split test --model /tmp/nail-multiview/mobilenet_nail_multiview.pt --out /tmp/nail-fresh-eval
```

The second checkpoint is saved as `results/mobilenet_nail_multiview_research.pt` for local research. It was trained with the PALM sample and must stay within PALM's noncommercial research terms.

## Recovery run, 15 December 2026

The [recovery report](OVERNIGHT_REPORT.md) records six newly selected PALM subjects, source hashes, two passes of human-drawn visible/empty/uncertain labels, three controlled fine-tunes, a separate visibility gate, and frozen validation/test audits. The best of the new candidates on its **one** new PALM test subject reached 0.723 mean IoU on five visible crops, but still painted 535 pixels on a hidden fingertip. Every candidate still painted the user's side-view thumb in the private laptop frame, and the gate rejected some genuine nails on the public dataset. These are research diagnostics, not deployable models or production accuracy estimates. No app integration was made.

An additional four-subject cohort was labeled with validation and test subjects held apart from training. Its extra fine-tune changed the new test pose's visible-nail mean IoU only from 0.616 to 0.621, and the one partial-edge nail stayed near 0.34. It removed 33 false-painted pixels on the only nail-absent crop where the prior model painted anything; the other three were already empty. Public CC0 test IoU fell slightly from 0.834 to 0.831, and the visibility gate reduced it further. On the user's laptop frame, the side-view thumb still had 118 painted pixels, versus 127 for the prior candidate, with visible skin spill in both. See the [second-cohort visual](examples/recovery_cohort2_comparison.png) and exact audit JSONs in `results/recovery_cohort2_*`. The background runner was stopped at the user's request; subsequent work continues in this chat.
