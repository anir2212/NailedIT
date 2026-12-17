# Review and correct the nail training masks

Open [the local annotation editor](../../public/lab/nail-annotator.html) in a browser. It is a standalone HTML file, so no server or account is needed. The editor keeps the image and edits on this laptop.

Use **Open image or JSON** to load one of these prepared review packets from `prototype-results/nail-mask-review/`:

- `0095-25-MCU_04-Index.review.json`
- `0095-25-MCU_04-Middle.review.json`
- `0095-25-MCU_04-Ring.review.json`

The existing polygon is blue. Drag a blue point to correct it, click a blue edge to insert a point, or right-click a point to remove it. The shaded area is the polygon that will become the training mask. Trace only the **visible nail plate**; do not invent the portion hidden by the finger or camera angle. Use **Zoom** for edge work and **Undo edit** if needed. Set **View** to the appropriate angle and **Visible plate** to *Partly visible* for a nail whose plate is only partly seen. Choose *None* when the nail plate cannot be seen at all.

Use **Export annotation JSON** when finished. The browser downloads a `-corrected.json` file. Send those corrected JSONs back here for inspection, import, training, and evaluation. The original labels remain untouched.

To import corrected files locally:

```sh
python3 experiments/nail_masks/import_review_edits.py \
  --labels experiments/nail_masks/recovery_manual_labels_v2.json \
  --edits path/to/Index-corrected.json path/to/Middle-corrected.json \
  --out prototype-results/nail-mask-review/labels-user-corrected.json
```

The packets contain PALM sample images for private, noncommercial review. Keep them and the exported JSONs out of a public repository.
