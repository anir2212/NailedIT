# Try-on: other uses and rendering quality (research, 17 December 2026)

Nothing was downloaded or run for this note. "Unverified" means no primary source was found or read. "Estimate" means our own arithmetic or judgement, not a measurement.

## How try-on works today

There are two renderers.

| Route | Renderer | What it does |
|---|---|---|
| `/try-on` (linked from the shop) | `src/features/vision/renderer2d.ts` | MediaPipe hand joints place a drawn nail shape; a crop of the design image fills it. Live camera and still photo. |
| `/lab/try-on` | `src/features/nailpaint/` | Still photos. A YOLOv8 nail mask (server on Modal or local) finds each plate. The design is unrolled from the source nail, cleaned (`designReader.ts`), fitted to the wearer's nail (`fitArtwork.ts`, `retarget.ts`) and painted on a curved surface with light, reflections, blur and grain measured from the photo (`nailSurface.ts`, `handPhoto.ts`, `nailTryOn.ts`). No generative model. |

The second is much better than the first, and the shop does not use it yet.

Quality, judged by eye from a few internal comparison images (not in the repo):

- **Good:** plain colours sit convincingly on the nail, with plausible shadow, grain and a moving highlight. Simple flat art survives.
- **Weak, rendering:** real gel has richer glitter, sharper and more varied reflections, and a wetter edge. Ours looks smoother and more uniform.
- **Weak, design transfer:** complex designs blur, leave ghost shapes from overlapping petals, or lose thin lines. Raised 3D charms become flat print. A relighting model cannot fix these, because the error is already in the texture.
- **Generative comparison:** one image from a general-purpose chat image generator looked glossier than ours, but redrew the art. One flower cluster turned into a blob, and finger position and skin also shifted. For a shop that manufactures the design shown, that is a failure.

### Two licence and privacy points to settle first

1. `modal/nail_finder.py` runs Ultralytics. Ultralytics states that commercial products and SaaS need either AGPL-3.0 compliance (release the whole derivative work, including models trained with it) or a paid Enterprise licence: <https://www.ultralytics.com/license>. The nail weights are labelled CC BY 4.0 by their author (<https://huggingface.co/mnemic/nails_seg_yolov8>), which does not remove Ultralytics' claim. The training dataset's licence is unverified (the page returned 403). Resolve this before selling try-on to anyone.
2. The privacy notice and `/try-on` say hand photos stay on the device. `/lab/try-on` on the hosted site sends the photo to Modal to find nails. Update the wording before that engine moves into the shop, and again for any server-side image model.

## (a) Other uses

Difficulty is an estimate, relative to the current code. No willingness to pay has been tested, and no reliable nail-specific price list was found.

| Use | Who would pay | Difficulty | What is missing |
|---|---|---|---|
| Own press-on shop (today's plan) | The customer, through set sales | **Low** | Move the realistic engine into `/try-on`; handle server cost and consent. |
| Design sheet for the maker: flatten an inspiration photo into per-finger art with sizes | Nail studios, custom press-on sellers | **Low to medium** | `unrollDesign` and the photo sizer exist. Needs print scale, correction controls, export. |
| Salon "see it on your hand before you book", with the salon's own catalogue | Salon, monthly fee | **Medium** | Accounts per salon, upload flow, share links, privacy terms. |
| Proof image for made-to-order sellers (marketplace and social sellers) | Seller, per order or monthly | **Medium** | Same as above plus a simple review page. |
| Widget for press-on, polish or wrap brands | Brand, licence fee | **High** | Embeddable SDK, brand art formats, skin-tone and device QA, live video (the realistic engine is stills only), clean model licences. |
| Print files for nail printers, decals and wraps | Printer or decal maker, or the salon using one | **Medium to high** | Millimetre-accurate scale and colour calibration, device formats (unverified). |
| Temporary tattoo or henna preview | Studios, sticker sellers | **High** | Hand landmarks help, but skin-surface warping and segmentation are new work. |
| Rings and bracelets | Jewellers | **High** | 3D assets, finger occlusion and true size. Little of the painter carries over. |
| Pedicure | Salons, press-on toe sellers | **High** | No foot landmarks in the current stack, and new mask data. |

Established competition: Perfect Corp already sells polish, press-on and nail-art try-on to brands, with per-nail selection, quote-based (<https://www.perfectcorp.com/business/products/ai-nail-color>). The better opening is probably what this code already does unusually: turning **any inspiration photo** into a wearable and manufacturable design. We did not verify that competitors lack it. Users may upload other artists' designs, so a paid product needs a rights policy.

## (b) Open-weight image models

"Keeps the design" means the model cannot be trusted to keep it unless our code enforces it. **None of the generative models below guarantees pixel fidelity**, even with a mask or reference image. A hard mask only protects pixels outside the nail.

| Model | Licence, commercial use | Size and memory | M3 Pro 18 GB? | Use and fidelity risk |
|---|---|---|---|---|
| [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) | Apache 2.0, **yes** | 4B; about 13 GB VRAM; 4 steps; editing with several references | **Yes, quantised.** A [community 4-bit build](https://huggingface.co/Runpod/FLUX.2-klein-4B-mflux-4bit) reports about 11 s at 512x512 on this exact machine (not reproduced; editing speed unverified). Runs through [mflux](https://github.com/filipstrand/mflux). | Edit or harmonise. May redraw art. Best first candidate. |
| [Qwen-Image-Edit-2511](https://huggingface.co/Qwen/Qwen-Image-Edit-2511) | Apache 2.0, **yes** | 20B; VRAM not stated; example uses 40 steps | Unlikely to be practical (estimate) | Reference editing. Stronger but slow. Redraws. |
| [Boogu-Image 0.1 Edit / Edit-Turbo](https://github.com/boogu-project/Boogu-Image) | Apache 2.0, **yes** (stated for the project) | 10B; 12–16 GB needs offload or FP8; 25–50 or 4 steps | No Mac support documented | One reference only. Young project. |
| [SDXL inpainting 0.1](https://huggingface.co/diffusers/stable-diffusion-xl-1.0-inpainting-0.1) | OpenRAIL++-M, **yes with use restrictions** (read the licence text) | 1024 px; memory unverified | Probably (unverified) | Masked inpainting from text only. The card notes lossy encoding and imperfect realism. Weak for our need. |
| [FLUX.1 Fill dev](https://huggingface.co/black-forest-labs/FLUX.1-Fill-dev), [Kontext dev](https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev) | FLUX.1 dev **Non-Commercial**. The Fill card allows commercial use of outputs, but running the model in a paid service needs a licence (read the terms) | 12B | Marginal (estimate) | Strong inpainting and editing, but ruled out without a paid licence. |
| [IC-Light](https://github.com/lllyasviel/IC-Light) | Code Apache 2.0; weights [OpenRAIL-M](https://huggingface.co/lllyasviel/ic-light). Its background remover BRIA RMBG 1.4 is non-commercial | SD 1.5 based; memory unverified | Probably (unverified) | Relighting. Likely to shift colour and fine detail. |
| [PCT-Net](https://github.com/rakutentech/pct-net-image-harmonization) (harmonisation) | Code MPL-2.0; **weights licence not stated**; training data terms unverified | Small; size not stated; CPU inference supported | Yes (CPU) | Predicts per-pixel colour transforms rather than painting new pixels, so shapes survive. It can still shift the polish colour. |
| [Harmonizer](https://github.com/ZHKKKe/Harmonizer) | CC BY-NC-SA 4.0, **no** | About 20 MB | Yes | Useful idea (predicts filter settings), unusable commercially. |

[libcom](https://github.com/bcmi/libcom) packages several harmonisers; its Apache 2.0 code licence does not cover the individual models.

### Cost and latency on Modal

Current rates per second: T4 $0.000150, L4 $0.000206, L40S $0.000553, A100 40 GB $0.000608. The free plan includes $30 of compute a month (<https://modal.com/pricing>). Per-image figures below are **estimates**, and count GPU time only.

| Setup | Warm time per nail crop or contact sheet | Warm cost | Cold start |
|---|---|---|---|
| klein 4B on L40S | 1–3 s | about $0.001–0.002 | 30–90 s, about $0.02–0.05 |
| Qwen-Image-Edit on L40S | 30–60 s | about $0.02–0.03 | longer |
| PCT-Net on CPU | under 2 s | well under $0.001 | seconds |

With little traffic, cold starts dominate. Putting all five nail crops on one contact sheet could cost one generation per hand, but may lose resolution.

### How to keep the design faithful

Let the deterministic renderer own the design, and let a model contribute **only lighting**:

1. Render the nail as today. This is the reference.
2. Give the model the render on a tight nail crop and ask for a photographic version.
3. Never paste its pixels. Compare brightness between the two, blur that ratio so no line or motif survives, and multiply the render by it. Optionally add narrow bright highlights as a capped white layer.
4. Apply only inside the nail mask. Reject the result if the model moved the nail edge or motif.

Colour and line art then come from our render by construction. The cost is that the model cannot repair a bad texture or add real 3D relief, and may add little beyond what a better highlight function would.

## (c) Could an open-source LLM do the pixel edits?

**It cannot write the pixels.** A vision LLM such as [Qwen3-VL-8B](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct) (Apache 2.0) reads images and produces text. "Editing with an LLM" means the text drives something else.

| It can | It cannot |
|---|---|
| Choose values for filters we expose (gloss, highlight width, grain, shading strength) | Paint texture, reflections or detail itself |
| Flag obvious defects ("paint on skin", "motif cut off"), with errors | Measure colour or sharpness as accurately as a few lines of code |
| Help write or debug renderer code during development | Guarantee the same answer, or improve a look the filters cannot produce |

A quantised 8B model would probably fit in 18 GB (estimate, not tried). Projects such as [JarvisArt](https://github.com/LYL1015/JarvisArt) do drive Lightroom tools with a multimodal LLM, but its licence is non-commercial.

The renderer already measures brightness, blur, noise and reflections from the photo. An LLM guessing the same settings by looking is unlikely to beat measurement. Compare the three options:

| Option | Fidelity | Run cost | Likely gain | Effort |
|---|---|---|---|---|
| Tune the existing renderer against photos of real polish (by eye, or fit its constants numerically) | Exact and testable | None extra, on device | Real for gloss, edge and glitter; none for 3D charms | Days |
| Small harmonisation or "gloss" network trained on real-nail pairs | High if limited to smooth changes | Very low | Possibly good, but needs a licensed paired dataset we do not have | Weeks |
| LLM picking filter settings | Exact | Model hosting, seconds | Small (estimate) | Days |
| Generative editor | Poor without the lighting-only constraint | GPU | Better realism, unsure after constraint | Days to test |

Nail try-on research we found also separates a neural nail segmenter from a rendering algorithm ([Duke et al., 2019](https://arxiv.org/abs/1906.02222)). We found no open nail-specific generative try-on model; the search was not exhaustive.

## Recommendation

**Keep the deterministic renderer as the product. Do not put a generative model or an LLM in the render path yet.** Spend the next effort on design extraction (the most visible errors) and gloss, and ship that engine in `/try-on` once the licence and privacy points are settled.

Run one small experiment to decide whether a model is worth revisiting.

### Cheapest first experiment: lighting-only donor

**Cost:** no API or GPU money; roughly a day of work (estimate). Runs locally, so hand photos stay on the Mac.

1. Pick 20 nail crops from hands you have permission to use: varied light and skin tones, with plain, glitter and line-art designs.
2. Run each current render through FLUX.2 klein 4B (4-bit, mflux) with a fixed prompt and seed. Do this later, after checking the download source.
3. Build the hybrid with steps 3 and 4 above. Fix the blur size and highlight cap on 5 separate crops, not the 20.
4. Five people compare current against hybrid, blind, in random left/right order, at phone size: "Which looks more like a real painted nail?"

**Pass only if all hold:**

- The hybrid wins the majority vote on **at least 15 of 20** nails (about a 2% chance under coin-flipping, if nails are independent).
- Colour difference from the current render, ignoring brightness and highlight pixels (CIELAB a/b distance), has median at most 2 and 95th percentile at most 5.
- Zero pixels change outside the nail mask, and no rater reports a changed or missing motif.
- No more than 2 of 20 crops need rejecting for moved geometry.

**If it fails,** drop generative models for now and tune the highlight, glitter and edge functions against real-polish photos. **If it passes,** first check whether a hand-written highlight change can match it. Only then time klein on Modal and consider it as an optional "photo quality" button, never the live view.
