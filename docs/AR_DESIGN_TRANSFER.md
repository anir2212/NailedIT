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
