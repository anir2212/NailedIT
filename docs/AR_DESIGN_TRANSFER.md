# Per-nail design transfer for live AR try-on

This note documents one addition to the nail-paint pipeline: turning an
uploaded inspiration photo into a **per-finger design texture** that can be
mapped onto **live** nail geometry (`NailPlacement`, from hand-landmark
tracking) with a **curvature-aware** sampling warp and a composite that
keeps the wearer's own nail shading. It is written against
`docs/IMPLEMENTATION_PLAN.md`'s existing, owner-authored plan, which this
file does not edit.

## What problem this closes

Before this change:

- The still-photo pipeline (`src/features/nailpaint/{segment,swatch,paint}.ts`,
  used by `src/pages/lab/NailPaintLab.tsx`) already did real classical-CV
  per-nail extraction: GrabCut segmentation (`segment.ts`), a canonical
  normalised-nail-space resample (`swatch.ts`), and shading-preserving
  compositing onto a **photo** (`paint.ts`).
- The **live** AR path (`src/features/vision/LiveTryOn.tsx` +
  `renderer2d.ts`) never touched that pipeline. It painted every nail with a
  **centre crop of the whole flat art image**
  (`artUrlForFinger` / `artSourceRect` / `CENTER_CROP_FRACTION = 0.36`), with
  no per-finger extraction and no surface curvature -- just a flat decal.

This work adds the missing per-finger, curvature-aware bridge for the
`NailPlacement` (live-geometry) side, as three new pure modules plus one thin
canvas wrapper and a comparison lab page. It reuses the existing
segmentation/extraction code rather than duplicating it.

## Pipeline, step by step

1. **Per-nail design atlas** (`src/features/nailpaint/atlas.ts`)
   - Input: an inspiration photo's `ImageData` plus a detected `NailRegion`
     per finger (from `segment.ts`'s `segmentNail`, seeded the same way
     `NailPaintLab.tsx` already seeds it: hand landmarks ->
     `computeNailPlacements` -> a `NailPrior` per finger).
   - `buildDesignAtlas(img, regions)` calls `swatch.ts`'s existing
     `extractSwatch` once per finger. `extractSwatch` already performs the
     oriented-quad -> canonical-nail-space resample (cuticle/tip axis ->
     vertical, width -> horizontal, fixed `SWATCH_W x SWATCH_H` canvas) --
     this module does not reimplement that warp, it drives it per finger and
     adds a degenerate-input guard.
   - `isValidNailQuad` / `imageToCanonical` are the new, pure, tested pieces:
     the inverse of `canonicalToImage` (image point -> normalised `(t, s)`),
     used to prove the forward/inverse warp is consistent and to reject a
     degenerate quad (near-zero width or length) with `null` instead of
     dividing by zero.

2. **Curvature model** (`src/features/nailpaint/curvature.ts`)
   - The nail's cross-section (across its width) is modelled as an arc of a
     circle spanning half-angle `phiMax = strength * MAX_CURVATURE_PHI`
     (`MAX_CURVATURE_PHI = 1.3` rad, short of the `asin` singularity at
     `pi/2`). A point at *uniform* arc-length position `t` in `[-1, 1]`
     across the design texture projects, under an orthographic camera looking
     straight down the nail, to screen position
     `x(t) = sin(t * phiMax) / sin(phiMax)`. Because `sin` flattens away from
     0, equal steps of `t` near the edges produce smaller steps of `x`: the
     classic foreshortening of a surface curving away from the viewer.
   - Rendering needs the inverse -- given a screen column `x` in
     `[-0.5, 0.5]` (fraction across the nail's width), which texture column
     to sample: `curvedColumn(x, strength) = asin(x' * sin(phiMax)) / phiMax`
     (with `x' = 2x`, rescaled back to `[-0.5, 0.5]`). Its slope `dt/dx`
     grows towards the edges, i.e. more texture is packed into the same
     screen width near the edges than at the centre -- that packing is what
     reads as curvature.
   - **This is a parametric curvature approximation, not 3D reconstruction,
     depth estimation or a learned model.** It has no notion of the hand's
     actual depth map; it only foreshortens a flat texture the way a
     uniformly curved nail would, so a fixed single parameter (`strength`,
     0..1) stands in for "how domed the nail looks".

3. **Mapping onto a live placement + shading-preserving composite**
   (`src/features/nailpaint/curvedPlacement.ts`, pure; glued to pixels in
   `curvedRenderer.ts`)
   - `placementToTextureUV(across, along, curvature)` converts a screen
     point in the placement's own frame (`across` in `[-0.5, 0.5]`, `along`
     in `[0, 1]` cuticle -> free edge) to canonical texture UV, applying
     `curvedColumn` to `across`. `isValidPlacement` rejects a degenerate
     (near-zero width/length) placement before any division happens.
   - `sampleBilinearRGBA` / `sampleCurvedTexture` do the actual bilinear
     texture read, on a plain `{ width, height, data }` buffer -- not a DOM
     `ImageData` -- so this is directly unit-testable.
   - `compositeLuminance(design, frameLum, referenceLum, strength)` is the
     "preserve the wearer's own shading" step: it scales every channel of
     the design colour by the same factor
     `mix = 1 + strength * (clamp(frameLum / referenceLum, 0.4, 1.8) - 1)`.
     Scaling all three channels by one factor is exactly a luminance-only
     multiply -- the design's hue and chroma ratios are preserved, while the
     brightness tracks the real, observed highlights/shadows on the wearer's
     own nail. `strength = 0` reproduces the flat design colour (today's
     flat-crop look); `strength = 1` is full real-light modulation.
   - `curvedRenderer.ts`'s `paintCurvedNail` / `paintCurvedHand` are the thin
     canvas glue: rasterise the chosen `NailShape` outline
     (`nailShapes.ts`'s `createNailPath`, reused unchanged) into an alpha
     mask, read the live frame's luminance under that mask (normalised-
     convolution box blur, reusing `swatch.ts`'s `boxBlur`, the same
     technique `paint.ts` already uses so skin just outside the mask doesn't
     leak in), then for every masked pixel: curvature-warp + sample the
     atlas texture, composite its luminance against the observed one, and
     alpha-blend into the output buffer.

## What is tested, and how

All of the geometry/warp maths lives in three pure modules with vitest
suites next to them, following the existing `nailGeometry.test.ts` /
`nailpaint.test.ts` convention (plain typed arrays and `{x,y}` vectors, never
a DOM `ImageData` -- this project's jsdom test environment has no
`ImageData` constructor, confirmed directly: `typeof ImageData` is
`"undefined"` under `vitest run`, which is also why `extractSwatch`,
`paintNail`, `paintHand` and now `buildDesignAtlas` /
`paintCurvedNail`/`paintCurvedHand` aren't unit tested directly, consistent
with the rest of this codebase).

- `curvature.test.ts` (7 tests): identity at strength 0; the centre and both
  edges are fixed points; monotonic across the full `[-0.5, 0.5]` domain for
  several strengths; odd/symmetric (`f(-t) = -f(t)`); **edge columns
  compress more than centre columns** (checked via a finite-difference
  slope at `t = 0` vs `t = 0.47`, for several strengths, with the flat case
  showing no difference); never NaN or out-of-range for extreme/garbage
  input (`NaN`, `Infinity`, out-of-range `strength`).
- `atlas.test.ts` (7 tests): `isValidNailQuad` accepts a well-formed quad and
  rejects zero width, a near-zero-area quad, and a non-finite axis;
  `imageToCanonical` maps a **known quad to known normalised coordinates**
  (cuticle, tip, midpoint, +/- half width), round-trips against
  `swatch.ts`'s `canonicalToImage` convention by hand-deriving a forward
  point and recovering the same `(t, s)`, and **rejects a degenerate quad
  with `null` instead of producing NaN**.
- `curvedPlacement.test.ts` (16 tests): `isValidPlacement` degenerate
  rejection; `placementToTextureUV`'s centre/edge mapping and its
  cuticle-at-bottom / tip-at-top texture-row convention; bilinear sampling
  exactness and interpolation on a hand-built checkerboard buffer; that
  curvature leaves the centre column unchanged but visibly shifts an edge
  column's sample (using a 40px ramp texture, since a 2x2 texture is too
  coarse to show the shift); `compositeLuminance`'s neutral/brighten/darken
  behaviour, `strength = 0` passthrough, hue preservation (every channel
  scaled by the same factor), and clamping/no-NaN under extreme input.

Running `npx vitest run` before any change in this session: **12 test
files, 83 tests, all passing**. After: **15 test files, 113 tests, all
passing** (30 new tests, 0 removed, 0 changed in existing files).
`npx tsc --noEmit` and `npx vite build` are both clean with these files
included; `npx eslint` on the new files reports nothing.

## Per-frame cost

Live wiring into `LiveTryOn.tsx` (turning this into something that actually
runs every camera frame) was **not done** in this pass -- see Limits below.

I have **not measured a real number** for this, and did not want to invent
one. This repo's test environment is jsdom under vitest, and jsdom's
`HTMLCanvasElement.getContext("2d")` throws ("Not implemented... without
installing the canvas npm package") -- verified directly by calling it --
so `paintCurvedNail`/`curvedRenderer.ts` cannot run headlessly here at all;
getting a real figure needs an actual browser. What this pass *does*
provide is the instrumentation to get that number honestly, rather than a
number: `CurvedNailLab.tsx` times every `paintCurvedHand` call with
`performance.now()` and shows it live
(`data-testid="cost-readout"`, "`X.XX ms for N nails`"), so opening the lab
page in a real browser with a real photo gives a real reading immediately.

What I can say without measuring is the *shape* of the cost, from reading
the code: `paintCurvedNail` does one `document.createElement("canvas")` +
`fill()` + `getImageData()` per nail per call (the shape mask), then two
box blurs and a per-pixel curved-sample-plus-composite loop, all scaling
with nail pixel area. None of that depends on the design atlas, which is
why `buildDesignAtlas` must run once per upload, never per frame -- but the
mask/blur/composite pass itself would still run every frame if this were
wired into `LiveTryOn.tsx`, and creating a fresh canvas per nail per frame
is the obvious first thing to profile and likely cache (e.g. by
`(shape, rounded width, rounded length)`) before trusting this at a live
frame rate. Until that profiling happens in a real browser, I'm treating
"is this fast enough to wire into `LiveTryOn.tsx`" as genuinely unknown --
which is the other reason step 6 was left undone rather than shipped behind
a flag with an unverified performance claim attached to it.

## What was deliberately not done (and why)

- **Step 6, live wiring into `LiveTryOn.tsx`, was not done.** The task said
  to attempt it only if steps 2-5 are solid and tested, and to measure the
  per-frame cost before relying on it. Steps 2-5 are solid and tested; the
  per-frame cost is not measured (see above -- this sandbox's jsdom has no
  working 2D canvas context, so the relevant code cannot even run
  headlessly here) and, by inspection, involves a fresh canvas rasterisation
  and two box blurs per nail per call, which is a plausible place for a live
  18 fps loop (`LiveTryOn.tsx`'s `DETECT_INTERVAL_MS`) to stutter. Wiring it
  into `LiveTryOn.tsx` behind a flag without first getting a real
  measurement in a browser would mean shipping a performance claim I hadn't
  checked, so it was left out rather than shipped on a guess. `LiveTryOn.tsx`
  and `renderer2d.ts` are therefore **unchanged** by this work; today's flat
  centre-crop path is exactly as it was.
- The lab page (`CurvedNailLab.tsx`) takes **two uploaded photos**, not a
  live webcam feed. The task allowed either ("webcam or uploaded hand
  photo"); the photo path reuses the already-working `getHandLandmarker("IMAGE")`
  detection `NailPaintLab.tsx` already relies on, and keeps this change from
  touching any camera/video code path at all.
- The design-photo side of the lab page requires a **visible 5-finger hand**
  wearing the design (the same requirement `NailPaintLab.tsx`'s "hand" photo
  already has), so `buildDesignAtlas` can be driven automatically from
  `computeNailPlacements` + `segmentNail`, the same way the existing
  prototype builds regions for the customer's own hand. It does not reuse
  `NailPaintLab.tsx`'s tap-to-select flow (tapping a nail's base and tip in
  an arbitrary inspiration photo) -- that flow already exists and still
  works unchanged; this page demonstrates the new, automatic, all-5-fingers
  extraction instead of re-wiring the manual one.

## Limits (read before relying on this for anything real)

- **Not 3D.** There is no depth sensor, no stereo, no learned geometry. The
  curvature is one global parameter per nail, not a measured shape -- a
  nail that is flatter or more domed than the model, or whose curvature
  varies along its length, will foreshorten incorrectly at some strength
  setting.
- **Lighting.** `compositeLuminance` assumes the design's own flattened
  lighting (already removed in `extractSwatch`) plus the live frame's
  luminance compose sensibly; under very saturated or very dark lighting on
  the wearer's hand, the `[0.4, 1.8]` ratio clamp will visibly flatten
  highlights/shadows rather than blow them out or black them out.
- **Occlusion and overlapping fingers.** Mask rasterisation only knows the
  placement's own box; a finger occluded by another finger, or curled so
  its "nail" box lands on skin or a neighbouring nail, will still get
  painted there -- there is no occlusion test against other fingers or the
  rest of the hand.
- **Motion blur.** Not modelled at all; this was only exercised on still
  photos.
- **Extreme viewing angles.** `computeNailPlacements`'s own placement
  estimate already degrades for a nail seen near edge-on (documented in
  `nailGeometry.ts`); this module trusts whatever placement it's given, so
  it inherits that limit directly, and the curvature model's orthographic
  assumption gets worse as the true viewing angle departs from
  "looking straight down the nail."
- **Performance**, repeated from above: as written, the per-nail pass is a
  full canvas rasterisation + two box blurs + per-pixel curved sample, and
  its real-world cost is **not measured** (this sandbox has no working
  canvas 2D context to measure it with). The lab page exposes a live
  `performance.now()` reading for anyone opening it in a browser; a real
  live integration needs that profiled and, most likely, cut down (mask
  caching across frames) before it can be trusted at a live frame rate.
- **Atlas coverage.** `buildDesignAtlas` silently omits a finger whose
  region didn't segment cleanly (GrabCut fallback to a plain ellipse, or no
  region at all) -- the lab page surfaces this as "built for N/5 fingers",
  but a caller that doesn't check will just paint nothing on the missing
  fingers rather than erroring.

## Addendum: `loadOpenCV()` resolved before the runtime was ready

A later pass found and fixed a real bug that made this whole pipeline fail
silently in a browser, even though every unit-tested pure module above was
correct.

### The bug

`src/features/nailpaint/opencv.ts`'s `waitForRuntime` treated a
`@techstark/opencv-js` build's `window.cv` **thenable settling** as the
signal that OpenCV was ready:

```ts
if (typeof cv?.then === "function") {
  const thenable = cv;
  delete thenable.then;
  return void Promise.resolve(thenable).then(resolve, reject);
}
```

That thenable settles almost immediately -- well before the Emscripten
runtime has actually finished initialising. At the moment it settles, `cv`
has only Emscripten internals (`HEAP8`, `HEAPU8`, `preloadedImages`, ...) and
`cv.Mat` is `undefined`. Any caller doing `new cv.Mat(...)` -- which
`imageToRgbMat` does on every design/hand upload -- threw immediately,
silently (caught by the page's generic `catch (e) { toast.error(...) }`), so
uploading a design on `/lab/curved` (and the older `/lab/paint`) produced
nothing: hand detection would succeed, then `imageToRgbMat` would throw and
the page would just show a toast with no atlas and no result.

### How this was proven, in a real Chrome, not jsdom

jsdom never loads OpenCV at all (the `?url` script is just a path string
under vitest), so this cannot be caught by the existing unit suite. It was
reproduced with Playwright driving the installed Google Chrome
(`chromium.launch({ channel: "chrome" })`) against the real dev server:

```ts
const mod = await import("/src/features/nailpaint/opencv.ts");
const { cv } = await mod.loadOpenCV();
typeof cv.Mat; // "undefined" at the moment loadOpenCV() resolved
// ...then, after waiting several more seconds on the same `cv` object...
typeof cv.Mat; // "function"
```

Measured: `loadOpenCV()` resolved after ~710ms with `typeof cv.Mat ===
"undefined"`; waiting several more seconds on that same object, `cv.Mat`
became `"function"`. Confirms the diagnosis exactly: the promise settles
before the capability exists, and the object does eventually become usable
if something actually waits for it.

### The fix

`waitForRuntime` still drains the thenable (so it isn't left dangling and
nothing re-chains on it forever), but no longer treats its settling as
readiness. The only readiness signal is now the real capability, `cv.Mat`,
checked immediately and then polled every 50ms until it appears or the
existing 90s timeout (`"OpenCV took too long to load."`) fires -- both
preserved unchanged from before. `cv.onRuntimeInitialized` is also wired as
a fast path when a build supports it, but correctness never depends on it.

Re-running the same Playwright probe against the fixed code:
`loadOpenCV()` resolved with `typeof cv.Mat === "function"` immediately
(the opencv.js/wasm payload was by then cached by Chrome from the first
run, so it initialised in well under a second; the resolve condition is the
capability, not a fixed delay, so this is correct whether initialisation
takes 700ms or 9s).

A regression test, `src/features/nailpaint/opencv.test.ts`, guards this
without a real OpenCV runtime: it injects a fake `window.cv` whose `.then`
settles immediately but whose `Mat` only appears after a simulated delay
(via Vitest fake timers), and asserts `loadOpenCV()` does **not** resolve
until `Mat` exists, that it resolves immediately when `Mat` is already
present, and that the 90s-timeout rejection message is unchanged.

### Proof the fix unblocks the actual feature

With the fix in place, uploading `prototype-results/nail-paint/inputs/2.png`
as the design and `1.jpg` as the hand on `/lab/curved` (both have exactly
one MediaPipe-detected hand; `4.jpg` has none and was not used) now
produces a real result:

- `atlas-coverage`: "Design atlas built for 5/5 fingers."
- Curved mode `cost-readout`, steady state (first call includes one-time
  JIT/decode warm-up and reads higher): **~14-17ms for 5 nails** (roughly
  3ms/nail on a 900x1200 image).
- Flat mode (today's live centre-crop path, unchanged) `cost-readout`,
  steady state: **~0.5-0.6ms for 5 nails** -- i.e. curved mode is roughly
  25-30x more expensive than the flat decal it's being compared against,
  though both are cheap in absolute terms for a single still-photo call.
- Pixel proof the canvas is genuinely painted, not blank: comparing the
  curved-mode canvas against flat-mode canvas (same frame, mode toggled)
  found 16,905 of 1,080,000 pixels differing by a meaningful amount, all
  within one bounding box (`x: 241-660, y: 403-790`) that matches the
  fingers/nails region of the photo. Comparing curved mode against the
  *original, unpainted* hand photo (re-decoded and resized identically,
  outside the app) found 2,012 differing pixels in a tighter sub-region of
  that same bounding box -- fewer than the curved-vs-flat diff, which is
  expected and correct: curved mode's shading-preserving composite is
  designed to look closer to the wearer's real nail than flat mode's bold
  flat decal, not identical to an unpainted nail.

### Whether this was wired into `LiveTryOn.tsx` (it was not)

Step 6 (opt-in live wiring) was considered and **not done**, for a reason
beyond performance alone. The per-call numbers above are genuinely good --
low double-digit milliseconds for 5 nails is comfortably inside even a
tight frame budget -- but two things remain unverified and one architectural
mismatch remains unresolved:

1. **Only single still-photo calls were timed**, not a sustained loop at
   `LiveTryOn.tsx`'s actual detect interval. `paintCurvedNail` creates a
   fresh canvas and runs two box blurs per nail per call (noted as the
   first thing to profile in the original pass above); cumulative GC
   pressure or layout thrash over many seconds of continuous frames was not
   measured here, only a handful of discrete calls on a static image.
2. **The design-atlas input doesn't match `LiveTryOn`'s current input.**
   `buildDesignAtlas` requires a photo of an actual hand *already wearing*
   the design (so `segmentNail` + `extractSwatch` can extract a per-finger
   swatch) -- exactly what this lab page asks for. `LiveTryOn.tsx` today
   takes a flat product/catalog image with no hand in it at all
   (`artUrlForFinger`'s centre-crop path). Wiring the atlas in behind an
   opt-in flag would therefore need either a second, different upload flow
   (a hand-wearing-the-design photo, collected once per design) or a
   fallback when no such photo exists -- a product decision, not something
   to default on the strength of a performance number alone.

Given that, `LiveTryOn.tsx` and `renderer2d.ts` remain **unchanged**; the
flat centre-crop path is exactly as it was before this pass. The honest
status is: the piece this addendum was asked to measure (per-frame paint
cost) now has a real number, and it is favourable, but it does not by itself
resolve the input-format mismatch above, so wiring it in now would still be
a guess on that second question even with the first one answered.

---

## The input-format gap: Branch B, now implemented

The section below this one is the original design proposal, left as written. This section records
what a later pass actually built against it, so the document stops describing built work as a
proposal that "has no implementation behind it."

**What exists now:**

- `src/features/nailpaint/syntheticRegion.ts` -- `synthesizeNailRegion(shape, imgW, imgH)`, pure and
  fully unit tested (`syntheticRegion.test.ts`, 44 tests). It rasterises `vision/nailShapes.ts`'s
  `traceNailShape` into a 0/255 mask via a hand-written polygon-flatten + scanline fill (no canvas, no
  DOM -- `traceNailShape` already accepts any `PathSink`, proved headlessly by `nailShapes.test.ts`'s
  own recorder sink, so there was no canvas call left to isolate behind a wrapper), and returns a
  complete `NailRegion`: `u = (0, -1)`, `cuticle` at the bottom edge, `tip` at the top edge (the
  declared art-space convention below), and `width` = the silhouette's widest row span scaled by
  `SHAPE_WIDTH_SCALE[shape] ?? 1`. A degenerate size (zero, negative, `NaN`, `Infinity`) returns `null`
  instead of an empty or NaN-filled buffer. `NailRegion["method"]` gained a third value, `"synthetic"`,
  in `segment.ts` -- the only change to that file.
- `src/features/nailpaint/resolveAtlas.ts` -- `resolveDesignAtlas(cv, mat, img, hands, art, shape,
  loadFingerImage)`, the single entry point the proposal below asks for. Branch A
  (`regionsFromDetectedHand` + `buildDesignAtlas`, lifted unchanged from what was inline in
  `CurvedNailLab.tsx`) runs when `hands` is non-empty; Branch B (`synthesizeNailRegion` per finger,
  honouring `NailArt.perFinger` and falling back to `image`) runs otherwise. `buildDesignAtlas`,
  `extractSwatch`, the curvature modules and `renderer2d` are all called exactly as they already exist
  -- none of them changed. The result is `{ atlas, branch, coverage }`: `branch` is
  `"detected-hand" | "synthetic-shape"`, so a caller always knows which path produced the atlas. This
  file is glue (loads images, calls OpenCV), so -- like `buildDesignAtlas` itself -- it has no direct
  unit test; only the pure geometry it depends on does.
- `CurvedNailLab.tsx` now calls `resolveDesignAtlas` instead of erroring out when the design photo has
  no hand, and renders the branch explicitly (`data-testid="atlas-branch"`): "Branch A: real nails
  detected and segmented from this photo" or "Branch B: no hand detected -- synthesised from the
  '<shape>' shape...". A worse (synthetic) result is never shown without saying so. Changing the
  selected shape re-synthesises the atlas when Branch B is active (the mask depends on the shape); it
  does nothing when Branch A is active (a real segmented mask doesn't depend on the catalogue shape).

**What this does not solve, confirmed by building it (not just predicted):**

- **Orientation is still an assumption, not a measurement.** `synthesizeNailRegion` implements exactly
  one convention -- cuticle at the bottom edge, tip at the top -- because `NailArt` has no field to
  declare otherwise. A directional design (a french tip, a gradient, an asymmetric motif) uploaded the
  other way up will be synthesised upside down. Nothing here infers orientation from the art; it was
  not asked for and would be a guess dressed up as a feature.
- **No new fidelity.** Branch B still cannot recover shading, texture or depth the flat art never had.
  It crops the art to a real nail silhouette and lets the existing curvature/shading pipeline run on
  it; it does not make flat art photographic, and side-by-side with Branch A's real segmented mask, a
  Branch B atlas is visibly the lower-fidelity path (which is exactly why the lab page now says so).
- **Scale and tiling remain unmade decisions.** `synthesizeNailRegion` fills the art's own bounding box;
  whether a design authored for one nail size should fit, fill or tile a differently-proportioned nail
  is still nobody's decision, so this still just stretches.
- **Still unmeasured on a frame loop.** Nothing in this pass touched `paintCurvedHand`'s per-frame cost
  or `LiveTryOn.tsx`/`renderer2d.ts`, which remain unchanged. The sustained-frame measurement flagged as
  owed in the addendum above is still owed.

---

## The input-format gap, and a concrete way to close it (original proposal)

### The gap

The curvature pipeline works end to end, but only from **an inspiration photo of a hand already wearing
the design**. That is what `buildDesignAtlas(img, regions)` consumes: a `NailRegion` per finger carrying
a unit axis `u` from cuticle to free edge, `cuticle` and `tip` points, a `width`, and a **binary mask**
of the nail outline — all of which come from running MediaPipe plus `segmentNail` over a real hand.

The live try-on path consumes something completely different. `NailArt` is
`{ image: string; perFinger?: Partial<Record<Finger, string>> }` — flat image URLs with **no geometry at
all**. `renderer2d` compensates by taking a fixed centre crop (`CENTER_CROP_FRACTION = 0.36`) of the art
and drawing it into the nail quad.

So the two halves cannot currently be joined: a catalogue design has no nails to segment, and the atlas
builder has no way to invent them. This is an input-format mismatch, not a performance problem, and no
amount of profiling resolves it. It is also the gap between what the pipeline does today and the thing
originally asked for — *upload a design, see it on your own hands*.

### Why it is cheap to close

The repository already contains the missing piece. `src/features/vision/nailShapes.ts` exposes
`traceNailShape(path, shape, w, h, ox, oy)` and `createNailPath(shape, w, h, ox, oy)`, which draw a true
nail silhouette for each of the seven catalogue shapes (`oval`, `round`, `square`, `squoval`, `almond`,
`stiletto`, `coffin`), with per-shape width scaling in `SHAPE_WIDTH_SCALE`. Rasterising one of those
paths into a 0/255 buffer produces exactly the `mask` a `NailRegion` needs.

### Proposed design: resolve an atlas from either input

A single entry point, `resolveDesignAtlas(input)`, with two branches and a declared fallback:

**Branch A — the design photo contains a hand (today's behaviour).** Run the existing detection and
segmentation, build the atlas from the real regions. Highest fidelity, because the mask is the actual
painted nail.

**Branch B — the design is flat catalogue art with no hand.** Synthesise a `NailRegion` per finger
instead of detecting one:
- `mask` — rasterise `createNailPath(shape, w, h)` for the user's chosen shape into the art's bounding
  box, so the design is cropped to a real nail silhouette rather than a rectangle.
- `u` — the art's vertical axis by convention, cuticle at the bottom edge, tip at the top.
- `width` — the silhouette's widest span, already scaled by `SHAPE_WIDTH_SCALE`.
- Use `perFinger` art when present, otherwise the single `image` for every finger.

Then `buildDesignAtlas` and the curvature mapping run **unchanged** on the result. The flat centre-crop
stops being a separate rendering path and becomes just the degenerate case of the same pipeline.

**Branch selection:** attempt A, and fall back to B when no hand is detected. That is a one-line policy
and it is honest in both directions — the user is never silently given a worse result without the system
knowing which path it took, so the lab page should display which branch produced the atlas.

### What this does not solve, and should not be claimed

- **Orientation.** Branch B assumes the art's "up" is the direction from cuticle to tip. Directional
  designs — french tips, gradients, asymmetric motifs — will be upside down half the time unless the
  catalogue declares an orientation. A new optional field on `NailArt` is the obvious fix and is a
  product decision, not a technical one.
- **Scale and tiling.** A design authored for one nail size will be stretched to another. Whether to
  fit, fill or tile is a design decision nobody has made.
- **No new fidelity.** Branch B cannot recover shading or texture the flat art never had. It makes the
  design sit on a curved nail and keep the wearer's own highlights; it does not make flat art
  photographic.
- **Still unmeasured on a frame loop.** The measured cost (~14–17 ms for five nails) came from discrete
  still-photo calls. Nothing here changes the fact that a sustained-frame measurement is still owed
  before this is wired into live AR.

This section is kept as originally written, as the proposal it was. **Branch B has since been
implemented** against it -- see "The input-format gap: Branch B, now implemented" above this section
for what was actually built, what differs from the proposal below (the exact `width`/orientation
conventions had to be made concrete), and what is still unmeasured or unsolved.
