# Nail AR research plan

## Goal and scope

The target is a convincing, accurate try-on **when a hand is held still**, with acceptable tracking while it moves. The first release should support the back of the hand, one visible hand, nails large enough to resolve in the camera image, and a limited range of roll angles. A single RGB image cannot reveal artwork hidden around the nail's sides or free edge, so we will preserve the photographed design where observed and use a declared fallback for unseen areas.

This plan is separate from the existing commerce implementation plan. The current `/try-on` uses 21 hand landmarks to place a drawn nail shape, but those landmarks are joints, not nail contours. `src/features/nailpaint/segment.ts` already has a still-photo GrabCut segmenter and `src/features/nailpaint/{atlas,swatch,curvedRenderer}.ts` already prototype design extraction and curved compositing. We should measure them before replacing or integrating them.

## Milestone 1 — nail masks and tracking

**1A. Establish the baseline (implemented first).** Add `/lab/masks` to run the existing MediaPipe + GrabCut path on live camera frames, with just the masks visible. Show each finger's method (GrabCut or ellipse fallback), per-frame processing latency and effective update rate. Allow a frame export. Test on a real phone; local automated tests cannot establish visual accuracy. Do not conflate a plausible ellipse with a successful segmentation.

**1B. Make a labelled evaluation set.** With consent, record short clips from at least 10 people across skin tones, nail lengths, unpainted/painted nails, lighting, backgrounds, front/rear cameras and one/two hands. Split by *person*, not by frame. Annotate visible nail plate boundaries on about 200 held-out frames, including thumb and partial occlusions. Track cuticle, sidewall and free-edge errors separately. Keep any training people out of the test set. The browser camera frames stay local unless a participant explicitly opts to contribute them.

**1C. Compare candidates.** Use landmarks for finger identity when they are available, but add a nail-specific detector/segmenter that can find nails when the hand is cropped or MediaPipe misses it. Compare (i) geometry-only, (ii) current GrabCut, (iii) a small nail-specific segmentation model on fingertip crops, and (iv) a full-frame nail detector with local mask refinement. The first [public-dataset experiment](../experiments/nail_masks/README.md) showed that the crop model did not beat GrabCut and that landmark coverage was the larger failure on close-up images. Use SAM 2 as an **offline annotation assistant**, not an assumed mobile runtime; prompt, correct and verify its masks. Try published weights only after checking their dataset, output semantics and license. Fine-tune a compact segmentation network if the published model fails the held-out set. A model should predict nail plate, not whole fingertip, and optionally cuticle/free-edge landmarks and visibility. Browser deployment must have a WASM path for Safari/iOS; WebGPU can accelerate supported browsers. Never silently replace a low-confidence mask with a convincing-looking wrong paint overlay.

**1D. Stabilize masks and exploit stillness.** Match fingers by hand landmarks, reject implausible area/shape jumps, and smooth contours or logits in nail-local coordinates. Estimate motion from landmarks plus image flow. While the hand moves, use fast fingertip crops; once it is steady for a short window, run a higher-resolution refinement and fuse several aligned frames to reduce edge noise. Return to the fast path immediately on movement. Re-detect periodically and after tracking loss. Freeze or fade the overlay after short loss, and clear it after sustained loss. Test stationary jitter, deliberate movement, finger overlap, palm-facing views and entering/leaving the frame.

**Provisional gate:** On held-out stationary frames, mean per-nail IoU at least 0.85, 95th-percentile boundary error at most 3 image pixels when nail width is at least 30 pixels, and no painted pixels outside the annotated nail in at least 95% of usable frames. For motion, measure ID switches and p95 end-to-end latency, with a target of <=100 ms on the slowest supported test phone. These are goals to validate with the dataset and phone hardware, not claimed results. Report scores by finger, condition and device, plus the fraction of frames rejected as unrenderable.

## Milestone 2 — extract source designs without generation

Start with a clean per-nail photograph or design sheet. Detect/segment each source nail, locate cuticle and free edge, rectify to canonical `(across, along)` UV space, remove surrounding skin and reduce baked-in lighting. Existing `atlas.ts` and `swatch.ts` are a prototype. Preserve separate textures and assignments for accent nails. Provide correction controls for missed boundaries, finger assignment and orientation; do not automatically sample a single centre crop of a whole-hand photo.

Evaluate on 30–50 licensed inspiration images spanning flat colour, French tips, line art, glitter, chrome and complex hand-painted detail. Compare rectified texture to a manually corrected reference for boundary cleanliness, orientation, colour and feature position. Reject source photos too small, heavily occluded or too oblique to supply a trustworthy texture. Do this evaluation before fine-tuning a source-image extractor.

## Milestone 3 — attach the design to the tracked nail

Keep the plate mask and pose/UV map separate: a correct mask alone cannot stop a flower or stripe from stretching. Map the canonical design to a shallow curved nail surface, preserving aspect ratio and the cuticle-to-tip coordinate. Use the live plate mask as the clip region; render an extension beyond the real free edge as a separate shape with explicit occlusion against the finger. Estimate pose from nail contour, landmarks and temporal motion. Add modest lighting transfer from the real nail, without copying strong photographic glare from the inspiration image. Compare the result with flat decals using aligned stills and short clips before wiring it into `/try-on`.

For modest side angles, use a cylindrical/elliptic cross-section, angle-dependent foreshortening and a simple side colour/material extension. A single input photo cannot recover unseen artwork. For high-detail side art, ask for 2–3 source views or a flat design sheet; otherwise show the observed front surface and fade/continue the edge colour. At extreme angles, hide the overlay instead of inventing detail. This stays fully non-generative.

## Main technical risks

- **Phone resolution:** a 10-pixel-wide nail cannot have a crisp 3-pixel boundary. The app should guide hand distance, focus and lighting and report a minimum usable nail size.
- **GrabCut:** local colour separation can fail when skin and nail colours match, polish is reflective, or motion blur is present. Its ellipse fallback is a diagnostic, not a pass.
- **Model performance:** benchmark full pipeline time (camera capture, landmarks, crops, inference, postprocess, render), not just network inference. The current OpenCV and MediaPipe calls run on the main thread; any production pipeline should move heavy work off it where browser support permits.
- **Identity and occlusion:** nearby fingers can swap or overlap. Association must use landmarks plus continuity and visibility checks.
- **Design geometry:** good segmentation does not provide UV coordinates or unseen sides. Extraction and mapping need separate tests.
- **Licensing:** a public checkpoint is not automatically usable in a commercial product. Check model, code and training-data terms before adoption.

## Immediate experiment log

`/lab/masks` is the initial baseline instrument. The first public-dataset benchmark and a qualitative laptop snapshot review are recorded in [the mask experiment report](../experiments/nail_masks/README.md). No real-hand accuracy or phone performance result is claimed until it is run on annotated frames and target devices. Save a representative set of frame exports, record phone/browser, lighting, nail width and whether the mask is correct at the cuticle, sidewalls and free edge. The next implementation decision is driven by those results.

## References

- [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/web_js) — hand joints, used for coarse location.
- [ModiFace nail try-on research](https://arxiv.org/abs/1906.02222) — nail-specific segmentation and orientation for mobile AR.
- [SAM 2](https://github.com/facebookresearch/sam2) — promptable image/video masks and training code, useful for assisted annotation.
- [ONNX Runtime Web browser support](https://onnxruntime.ai/docs/get-started/with-javascript/web.html) — runtime constraints for mobile deployment.
