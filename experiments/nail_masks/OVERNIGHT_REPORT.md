# 04:28 nail-mask research run — failed to start

Scheduled start: 15 December 2026, 04:28 Asia/Singapore.

The launcher fired at 04:28, but the quota reader failed before any Codex research turn began: `quota unavailable: [Errno 2] No such file or directory: 'codex'`. The launchd job then restarted repeatedly, producing duplicate error lines. Both the launcher and its temporary keep-awake process were stopped at approximately 10:28 Singapore time. No overnight labels, training, evaluation, or AR code changes were made. The quota used by this failed run was not measured; a later direct read of the meter reported 4% used in the then-current five-hour window, which is not evidence of overnight consumption.

The cause was the launchd environment lacking the `codex` PATH entry. `overnight_0428_runner.py` now passes the absolute Codex binary path to the quota reader and refuses to start after its scheduled window. The failed job was not rescheduled. The earlier nail-mask research results in `README.md` predate this run.

## Recovery run started on 15 December 2026

The user requested a new run after the failed 04:28 attempt. This section will record the work from the new one-shot run.

Runner status (2026-12-15T02:31:59.196969+00:00): Codex CLI failed twice after turn 2; last measured usage was 8.0%.

## Recovery research, 15 December 2026

The direct read-only quota meter worked with automatic sandbox review. Its latest reading for this checkpoint was **54% used** in the 300-minute window (46% remaining). `overnight_0428_status.json` had not advanced beyond its earlier 16% reading when checked; use the direct meter for the current figure. No credentials were printed or saved.

### Data and labels

Selected six new PALM subjects before viewing model predictions: `0095`, `0030`, `0129`, `0071` for training, `0136` for validation, and `0139` for test. Each subject contributes one synchronized seven-camera pose. The [manifest](recovery_palm_manifest.json) records the exact image paths at pinned Voxel51 revision `9457c78e56288f120e667e68a37660496549e679`; [hashes](recovery_palm_sha256.json) verify the 42 downloaded JPEGs. The original images and 185 extracted fingertip crops are in `/private/tmp`, outside this repository. MediaPipe produced crops from 37 of 42 camera images. The same-pose views remain correlated and the studio background is shared across subjects.

The [first label pass](recovery_manual_labels.json) contains 32 training, 7 validation, and 8 test fingertip crops. The [second pass](recovery_manual_labels_v2.json), frozen before inspecting test predictions, adds three partial-edge training plates, two validation plates, and a partial-edge plus an oblique test plate. V2 has 35 training labels (22 empty, 9 visible or partial, 4 uncertain), 9 validation labels (3 empty, 5 visible or partial, 1 uncertain), and 10 test labels (5 empty, 5 visible or partial). Polygons were drawn by visual inspection at crop resolution; model output was not used as ground truth. Uncertain crops are excluded from training and scores. [Label checks](check_recovery_labels.py) verified crop existence, split membership, polygon bounds, and duplicate absence. Overlay review caught and corrected a validation polygon extending onto background.

The [PALM dataset card](https://huggingface.co/datasets/Voxel51/PALM) has conflicting license signals: its header says CC BY 4.0 while its text and the [upstream license](https://github.com/facebookresearch/PALM/blob/main/LICENSE) say Attribution-NonCommercial 4.0. Treat these images, annotations, and adapted weights as **noncommercial research artifacts** pending clarification. The [CC0 public nail dataset](https://github.com/vpapenko/nails-segmentation-dataset) remains separate. A [CC BY 4.0 HGM-4](https://data.mendeley.com/datasets/jzy8zngkbg/2) source was reviewed, but its public metadata API returned HTTP 401 here; no HGM images were labeled.

### Controlled experiments

The original multi-view checkpoint was compared with three eight-epoch fine-tunes from the same public MobileNet starting point: expanded PALM data with original loss (`standard`), the same data with threefold BCE weight on empty masks (`empty3`), and V2 data with three added partial-edge plates (`edge`). Public CC0 train crops remained in the mix; the original 10-image CC0 test split and PALM subject `0139` were never used for training or threshold selection. A separate linear visibility gate was fitted on frozen encoder features, with its threshold selected on subject `0136` using a threefold false-visible cost. V1 labels were used for the first three gates and V2 for the edge gate. The chosen gate threshold was 0.10 for all four, which shows how little the one-subject validation set constrains it.

| Candidate | V2 validation visible IoU (5 crops) | New test visible IoU (5 crops) | New test mean empty false paint, raw / gated (128² px, 5 crops) | Public CC0 test IoU, raw / gated (52 crops) |
|---|---:|---:|---:|---:|
| Existing multi-view | 0.457 | 0.691 | 427 / 145 | 0.849 / 0.749 |
| Expanded data, original loss | 0.264 | 0.723 | 107 / 107 | 0.837 / 0.786 |
| Expanded data, empty BCE ×3 | 0.213 | 0.705 | 79 / 79 | 0.836 / 0.785 |
| Three added partial-edge plates | 0.352 | 0.687 | 74 / 74 | 0.834 / 0.817 |

The expanded-data model improved the **single** new test subject's mean IoU and reduced false paint, but it was substantially worse on the separate validation subject. The weighted loss lowered false paint further and lost more visible-nail recall. On the new test subject, each new model still painted **371–535 pixels** on one nail-absent ring fingertip; the visibility gate accepted that crop. Baseline gate rejected three of five empty test crops, while standard and empty-loss gates rejected four; their remaining false-painted crop was accepted. The edge gate rejected three of five. On the public positive-only crop test, the gates rejected 1–6 real nails. This is not a generalization or production accuracy estimate: validation and test each represent one subject and one pose; public subjects are unknown. Full per-crop IoU, precision, recall, false-painted pixels, angle groups, and symmetric boundary p95 are in the [audit JSON files](results/).

For the expanded-data model on that test pose, mean IoU was 0.702 on two front nails, 0.784 on two oblique nails, and 0.644 on **one** partial-edge nail. Mean precision was 0.833, recall 0.854, and symmetric boundary p95 6.14 pixels at 128×128. The one-edge example is not an angle-specific performance estimate. The visibility gate did not change these five positive masks or the one remaining false-painted empty mask.

On the private 640×360 laptop frame, kept outside the repository, all four gated candidates accepted the side-view thumb and still painted fingertip skin. Union paint ranged from 609 to 682 pixels; this is **not** an IoU measure because no human mask exists for that frame. The local Python pipeline took roughly 0.51–0.52 seconds after first-run overhead, with about 80 ms per crop-model-plus-gate call, on this machine and this one frame. See [numeric private audit](results/recovery_private_audit.json). No `/try-on` integration was changed. **Do not deploy these checkpoints.**

Next: obtain more independent people and recording sessions with actual partial-edge and hidden-plate examples; obtain a second human review of polygon boundaries; reserve several whole subjects for an untouched final test. Then repeat visibility and segmentation training with group-level model selection, measure temporal stability and browser latency, and only prepare a laptop AR prototype if both false paint and edge precision improve materially.

### Second cohort and handoff to live chat

The recovery run then selected four more PALM subjects (`0019`, `0120`, `0056`, `0205`) before model predictions. Subject `0056` supplied validation labels and `0205` supplied the new test pose; their [manifest](recovery_cohort2_manifest.json), [labels](recovery_cohort2_labels.json), and [frozen protocol](recovery_cohort2_protocol.json) are in this directory. The new fine-tune and visibility gate were trained before opening test predictions. The user asked to continue visibly in chat; the background job was stopped after training and both audits finished. Its model, gate, and audit JSONs are in `results/recovery_cohort2_*`.

| Second-cohort test (one subject/pose) | Prior edge model | New fine-tune |
|---|---:|---:|
| Visible nail mean IoU, four crops | 0.616 | 0.621 |
| Partial-edge IoU, one crop | 0.340 | 0.337 |
| False-painted pixels on four no-nail crops, mean | 8.25 | 0 |
| Public CC0 test IoU, 52 crops, raw | 0.834 | 0.831 |
| Public CC0 test IoU, visibility gated | 0.801 | 0.781 |

The improvement is confined to the four empty crops in this single pose; the partial-edge nail did not improve, and the gate rejected more true public nails. A local check on the private laptop frame showed 118 painted thumb pixels for the new crop model versus 127 for the prior edge model, with visible skin spill in both. The private image remains outside the repository. These are diagnostic results, not a reliable accuracy estimate. No live AR model was changed.

[Visual comparison](examples/recovery_cohort2_comparison.png) shows the single partial-edge test nail (green human outline, red predictions) and the one nail-absent crop where the prior model painted 33 pixels. The new model removed those 33 pixels but still misses much of the edge nail. This chat took over the research after the background audit finished; the background job is stopped.

In the live-chat follow-up, the new model's visibility gate assigned the private side-view thumb a visible-nail probability of **0.98677**, above its validation-selected threshold of **0.20**, and accepted it. The crop model painted 118 thumb pixels on that frame; visual review still shows skin spill. This is one private frame without a human reference mask, so it is a qualitative failure check rather than an accuracy score.
