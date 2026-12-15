# Handoff: live YOLO nail-mask experiment

## Current state

- User's goal: accurate nail-plate masks for a live laptop AR try-on, especially stationary and edge-on nails. No generative image model.
- User selected [mnemic/nails_seg_yolov8](https://huggingface.co/mnemic/nails_seg_yolov8), a YOLOv8 segmentation checkpoint. The model is CC BY 4.0 and was trained on [Personal Projects/Nails Segmentation](https://universe.roboflow.com/personal-projects-jfbag/nails_segmentation). The `.pt` is a Python pickle checkpoint; Hugging Face flags it as unsafe because it contains Ultralytics/PyTorch classes. Its verified SHA-256 is `99b7d1c6ceb4bde32d80fe7ae8c8eb809c27d99b55cf9db54b6692afe68f4070`.
- The isolated live lab page is [`public/lab/yolo-nail-live.html`](../public/lab/yolo-nail-live.html), served at <http://127.0.0.1:8080/lab/yolo-nail-live.html>. The local Python inference server is [`experiments/nail_masks/live_yolo_server.py`](../experiments/nail_masks/live_yolo_server.py) at `127.0.0.1:8766`. The page sends JPEG camera frames to localhost and receives a transparent red PNG mask. Snapshot downloads show the exact analyzed frame beside the mask.
- Default mode is **Full frame · 1280** at confidence 0.25 because the user said 1280 looked good. The server now selects Metal (`mps`) automatically on this laptop. The page also offers 960 and 640 input resolution. A tracked-hand crop was tried, but removed from the page after Metal made full-frame inference fast enough; it added complexity and could drift while moving.
- Restart from the project root with `./experiments/nail_masks/run_hf_yolo_live.sh`. It downloads and hash-checks the model if absent, creates an ignored local virtual environment if needed, starts the model server, and starts Vite if either is offline. The current checkpoint and evaluation outputs are under ignored `prototype-results/`.

## Measured results

- On the user's previously saved 640×360 camera frame, full-frame YOLO at 1280 found five nails. The page was tested in headless Chrome with that frame as a fake camera; the [exact comparison snapshot](../prototype-results/hf-yolo-metal-live-snapshot.png) showed all five red masks on nails. This is qualitative because no human reference mask exists for that frame.
- CPU inference at full-frame 1280 took roughly 500 ms on that frame. Metal took about 48 ms warmed up in a direct benchmark. In the browser fake-camera test, warmed-up round trips were roughly 55–100 ms; first inference was ~155 ms. The preview draws at browser frame rate between mask updates. This is a single-machine performance check, not an across-device estimate.
- Full-frame PALM audit at 1280 and confidence 0.25: first held-out subject (`0139`), five visible crops: mean IoU **0.675**, one edge crop **0.485**, five no-nail crops **0 false-painted pixels** average. Second held-out subject (`0205`), four visible crops: mean IoU **0.664**, one edge crop **0.745**, four no-nail crops **32 false-painted pixels** average. The prior local MobileNet candidates scored 0.687 and 0.621 mean visible IoU on those same respective test sets. Only one pose per subject is represented; labels are provisional and not yet user-corrected. The second validation subject had major false paint on a no-nail crop, and the first validation subject had poor IoU. See [`prototype-results/hf-yolo-fullframe-palm-audit.json`](../prototype-results/hf-yolo-fullframe-palm-audit.json) and [`evaluate_hf_yolov8_full.py`](../experiments/nail_masks/evaluate_hf_yolov8_full.py).
- The model also ran on all 81 labeled PALM fingertip crops with highest-confidence instance selection; this is a different input mode and sometimes selected an adjacent finger's nail. See [`prototype-results/hf-yolo-palm-audit.json`](../prototype-results/hf-yolo-palm-audit.json) and [`evaluate_hf_yolov8.py`](../experiments/nail_masks/evaluate_hf_yolov8.py). Full-frame evaluation is more representative of the live page.

## What to do next

1. Ask the user to save comparison snapshots from the live page with the thumb nearly edge-on, slow rotation, and no visible nail plate. Keep images local/ignored. Compare the red mask to the visible plate, especially skin spill and missed slivers.
2. Obtain corrected human polygons for several of those frames. Report per-view IoU, precision, false-painted pixels on absent nails, and stationary boundary jitter. Freeze validation/test people or sessions before threshold tuning.
3. Improve fast-motion alignment if it remains visible. The current full-frame mask overlays the latest inference result on the current video frame, so it can trail motion by one model round trip. Consider MediaPipe-based per-finger tracking between YOLO updates; avoid warping a mask so aggressively that it changes the stationary edge.
4. Keep this as a lab path until the edge-on and absent-nail tests pass. The production live try-on in `src/features/vision/LiveTryOn.tsx` has **not** been switched to YOLO.

## Verification already done

- Python syntax checks for the server and both evaluators; shell syntax check for the restart script.
- Local `/health` and `/infer` responses confirmed; `/health` reported `device: mps`.
- Headless Chrome fake-camera test started the page, received five masks, and saved a snapshot. No real camera was accessed during automated tests.
- Real live camera still needs the user's visual check after refresh. Both local servers were running when this handoff was written; check `/health` if the page says offline.
