# Correct the side-view nail masks in CVAT Online

The prepared files are in `prototype-results/nail-mask-cvat-review/`:

- `images.zip`: three 256×256 side-view nail crops.
- `annotations.json`: their existing nail polygons in COCO 1.0 format.

1. Open <https://app.cvat.ai/> and create a task named `NailedIT side-view nail review` in your personal workspace. Add one label named **nail** and choose `images.zip` as the task images.
2. When the task is ready, use **Actions → Upload annotations**, choose **COCO 1.0**, and upload `annotations.json`. The three existing polygons should appear. If the task already contains other annotations, this upload replaces them.
3. Open the task's annotation job. Zoom in and adjust each polygon around only the **visible nail plate**. These images are edge-on/partly visible; do not extend the polygon around the hidden part. Use polygon shapes, not brush masks. Save changes.
4. From the task, choose **Actions → Export task dataset → COCO 1.0**. Leave **Save images** off; annotations-only export works on CVAT's free plan. Download the finished ZIP from **Requests**.
5. Send the ZIP back here. It can be imported into a new label file, preserving the original labels and the validation/test splits.

The images are from a PALM research sample. CVAT Online stores uploaded images on a third-party service; use this route only if you are comfortable uploading these samples. Do not publish the files in a public repository.

To reproduce the package:

```sh
python3 experiments/nail_masks/cvat_review_bridge.py pack \
  --labels experiments/nail_masks/recovery_manual_labels_v2.json \
  --crops /private/tmp/nailedit-palm-recovery-crops \
  --out prototype-results/nail-mask-cvat-review \
  --names 0095-25-MCU_04-Index.png 0095-25-MCU_04-Middle.png 0095-25-MCU_04-Ring.png
```

To import a corrected CVAT COCO export:

```sh
python3 experiments/nail_masks/cvat_review_bridge.py import \
  --labels experiments/nail_masks/recovery_manual_labels_v2.json \
  --coco path/to/cvat-export.zip \
  --out prototype-results/nail-mask-cvat-review/labels-user-corrected.json
```
