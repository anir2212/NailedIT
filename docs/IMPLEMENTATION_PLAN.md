# NailedIT: Website Implementation Plan

Audience: the two founders and any developer joining the project.

## Purpose & constraints

- **Market:** launch in Singapore.
- **Team:** 2 founders, no external funding.
- **Spend:** S$0 during the website phase (Milestone 1). Every service used has a free tier.
- **Approach:** lean. Build the website first, then validate the business with real customers before spending money on suppliers, domains or ads.

Market, unit-economics and VC analysis live in the separate business research doc, "NailedIT: Market Research, VC Review & Unit Economics". This plan does not repeat those numbers.

## Current state (updated 8 Dec 2026)

Milestone 1 website work is built **local-first**: everything works in the browser today with no accounts, and switches to Supabase + Stripe once the keys are added (see [BACKEND_SETUP.md](BACKEND_SETUP.md)).

| WP | Status | Where |
|---|---|---|
| W0 clean-up | Done | Bug fixes, pricing in [pricing.ts](../src/data/pricing.ts), PostHog wrapper [analytics.ts](../src/lib/analytics.ts) (no-op until `VITE_POSTHOG_KEY` is set), [vercel.json](../vercel.json) |
| W1 backend & accounts | Code written, not deployed | Schema + RLS + storage in [supabase/migrations](../supabase/migrations); client in [supabase.ts](../src/lib/supabase.ts); magic-link and Google sign-in on `/account` when configured. Persisted state in [src/store](../src/store) (IndexedDB) |
| W2 configurator & cart | Done | Design → shape/length/finish → 10-finger sizes → set summary with "arrives by" → bag (`/cart`). Upload with whole / single-crop / per-finger crop ([UploadCropDialog.tsx](../src/components/configurator/UploadCropDialog.tsx)). Fit Guarantee, aftercare and PDPA pages |
| W3 checkout & orders | Local test orders work; Stripe code written, not deployed | `/cart` places a local test order (no payment) or, when configured, uploads designs to Storage and redirects to Stripe via [create-checkout](../supabase/functions/create-checkout/index.ts) (multi-set orders) and [stripe-webhook](../supabase/functions/stripe-webhook/index.ts) |
| W4 accounts, My Designs, admin | Done (local data) | `/account`, `/account/designs`, `/account/orders/:id` (timeline, proof approve / request changes, reorder), delete-my-data. `/admin` batch queue, status actions, proof upload, tracking; `/admin/orders/:id/spec` printable spec sheet (browser "Save as PDF") |
| W5 fit engine & photo try-on | Done, needs real-hand testing | Photo sizer [src/features/sizing](../src/features/sizing) (card homography, +0.5 mm curvature, spare when ≤0.15 mm slack); photo try-on in [src/features/vision](../src/features/vision). AI generation not built (no free option confirmed): "coming soon" label |
| W6 live AR v1 | Done, needs phone testing | `/try-on` live camera with MediaPipe, One Euro smoothing, finishes, in-app-browser fallback, snapshots to My Designs |
| W7 polish | Partly done | Route code-splitting, mobile layouts, empty/error states. Still to do: Lighthouse pass, SEO metadata, Playwright test in the repo, device QA |

**Local-first caveats.** Until Supabase is connected, the admin page only sees orders placed in the same browser, uploaded images live only on that device, and "orders" are test orders with no payment. Prices live in two places that must match: `src/data/pricing.ts` and `PRICES_CENTS` in `create-checkout`.

**Needs a real device before launch:** live AR on 3 phones incl. Instagram/TikTok in-app browsers; photo sizer accuracy against calipers; back-of-hand detection.

## Architecture

- **Frontend:** keep Vite + React + TS + shadcn. Add `zustand` with localStorage persistence for the configurator and cart, replacing the App-level `useState` in [App.tsx](../src/App.tsx). Use the already-installed `@tanstack/react-query` for server data.
- **Backend: Supabase.**
  - Auth: email magic link + Google.
  - Postgres with row-level security.
  - Storage for uploads, proof photos and generated designs.
  - Edge Functions for Stripe, AI and ops.
  - Free tier: 50k monthly active users, 500 MB database, 1 GB storage. Pro is $25/month.
- **Payments:** Stripe Checkout in SGD with **PayNow** and cards. A Checkout Session is created in an Edge Function, and a signed webhook writes the order.
- **Email:** Resend (free tier) for order and status emails.
- **Analytics:** PostHog (free tier). Track funnel events (view, try-on, size-complete, checkout, paid, reorder). These drive the lean decisions.
- **Hosting:** Vercel or Netlify free tier.

**Zero-cost rule for the website phase:** every service above has a free tier.

- Supabase, Vercel, PostHog, Resend and MediaPipe all have free tiers.
- Stripe has no monthly fee and stays in **test mode** until the business milestones. Its fees only apply to real payments.
- No paid APIs or paid SDKs.
- Domain: use the free `*.vercel.app` subdomain until launch.

## Data model (Supabase)

| Table | Purpose |
|---|---|
| `profiles` | User details (id, name, phone, address, PDPA consent timestamps) |
| `sizing_profiles` | Per user: per-finger width in mm and size for **both hands (10 fingers)**, method (manual / photo / kit), confidence, created_at |
| `designs` | Catalog, migrated from [designVariants.ts](../src/data/designVariants.ts): family, variant, image, tier, base price, complexity |
| `saved_designs` | User's favourites, plus custom and AI designs (prompt, inspo image path, generated image path, shape, length, finish) |
| `orders` and `order_items` | Design, shape, length, sizing snapshot, add-ons, price, Stripe IDs |
| `order_events` | Status timeline: paid, sent to studio, in production, proof uploaded, approved, shipped, delivered. Includes `proof_photo_path`. |
| `studios` and `production_batches` | Vietnam partner studios and the weekly batches |

## Features by area

1. **Configurator.** Replace the 3-step page with: Design → Shape & **Length** (short, medium, long) → Size (10 fingers, or "use my profile") → Finish (glossy, matte, chrome, cat-eye) → add-ons. Show live price and an estimated delivery date ("Arrives by …", worked out from the weekly batch cutoff).
2. **Sizing.** Three paths:
   - **(a) Manual**, using the existing chart.
   - **(b) Photo sizer.** The user photographs their hand with a credit card (85.60 × 53.98 mm). They tap the 4 card corners, which gives a homography and a pixel-to-mm scale. They then tap the two edges of each nail, which gives a width in mm. That width maps to a size through a `sizeChart` config built from the studio's real tips.
     - Add +0.5 mm to correct for nail curvature.
     - Flag any finger within 0.3 mm of a size boundary and add the adjacent size as a spare.
     - Automatic card and nail detection with OpenCV.js comes later.
   - **(c) Order a sizing kit**, as a fallback.
   - Results save to `sizing_profiles`.
3. **Try-on.**
   - **(a) Photo try-on.** Run MediaPipe Hand Landmarker on an uploaded still and draw 2D nail shapes at the fingertips. This works in every in-app browser.
   - **(b) Live AR** (see [AR try-on plan](#ar-try-on-plan)).
4. **Upload your own design → try it on.**
   - The customer uploads an image (their own art, a Pinterest inspo picture, or a photo of nails), up to 10 MB, JPG/PNG/HEIC. It is stored in Supabase Storage, in a **private bucket**.
   - A free in-browser cropper (`react-easy-crop`, MIT) lets them pick either one region to use as the nail texture on all nails, or a separate crop for each finger (up to 10, so accent nails are possible).
   - The crops are saved as a `custom_design` in `saved_designs` with the original image, the crop rectangles and the artist notes.
   - The same texture objects feed the photo try-on (W5) and live AR (W6). The renderer masks each texture to the chosen nail shape and length template, so the uploaded design appears on their nails in real time.
   - The spec sheet for the Vietnam studio includes the original upload, the crops and their per-finger assignment.
   - Everything runs client-side at zero cost.
   - Uploads are checked for minimum size, EXIF data is stripped, and there is a rights notice ("only upload designs you have the right to use").
5. **AI inspo-to-design (optional, zero-cost rule applies).**
   - Only build this if a **truly free** tier works. The candidate is the **Cloudflare Workers AI free plan**, which has a daily free allowance and includes `@cf/black-forest-labs/flux-1-schnell` (Apache-2.0). It is called from a free Cloudflare Worker, and no card is needed for the free plan.
   - Check during W5 that the free allowance covers about 20–50 generations a day, and that no paid plan or card is required.
   - **If it isn't free, leave the current mock button** (relabelled "Coming soon"), and keep the "Describe your design" text as a note for the nail artist. That note costs nothing and still helps.
   - If it is built: produce a **flat 10-nail design sheet** (not a whole hand), wrapped behind our own `generateDesign()` interface so the provider can change later. Add a per-user daily cap, block faces, and strip EXIF.
   - Paid models (fal.ai, Gemini, GPT-Image) are deferred to the business milestones.
6. **Accounts.**
   - Profile.
   - Sizing profile with an option to re-measure.
   - **My Designs**: saved catalog, custom and AI designs, plus try-on snapshots.
   - **Orders**: timeline, proof-photo approve / request-change, tracking.
   - **One-tap reorder.**
   - Subscription later.
7. **Ops admin** (`/admin`, role-gated):
   - Order queue.
   - Generate a **spec-sheet PDF** per order for the Vietnam studio: design image, per-finger sizes, shape, length, finish, colour references.
   - Batch builder.
   - Proof-photo upload.
   - Status updates that trigger emails.
   - Later, a light studio portal using magic links so Vietnamese techs can download specs and upload proofs themselves.
8. **Trust and content.** Fit Guarantee page, aftercare and removal guide, honest delivery estimates, and PDPA privacy notice and consent.

## New routes and files

- **Routes:** `/studio`, `/size`, `/try-on`, `/cart`, `/checkout/success`, `/account`, `/account/designs`, `/account/orders/:id`, `/admin`.
- **Supabase client:** `src/lib/supabase.ts`.
- **Configurator store:** `src/store/configurator.ts`.
- **Vision modules:** `src/features/vision/`:
  - `handLandmarker.ts` (lazy-loads `@mediapipe/tasks-vision`)
  - `oneEuroFilter.ts`
  - `nailGeometry.ts` (landmark to nail transform)
  - `nailShapes.ts` (SVG paths per shape, reusing the shape ids in [NailSelector.tsx](../src/components/NailSelector.tsx))
  - `renderer2d.ts`
  - `cameraSupport.ts`
- **Sizing modules:** `src/features/sizing/`: `homography.ts`, `sizeChart.ts`, `PhotoSizer.tsx`.
- **Edge Functions:** `supabase/functions/`: `create-checkout`, `stripe-webhook`, `generate-design`, `spec-sheet`.

## AR try-on plan

1. **Phase 0, a camera spike (days).**
   - Build a one-page test of `getUserMedia` plus MediaPipe in Safari, Chrome and the **Instagram and TikTok in-app browsers**, on 3 phones (an older iPhone, a recent iPhone, a mid-range Android).
   - Record FPS.
   - A Perfect Corp quote is only a benchmark, and comes in the business phase.
2. **v1, landmark-based 2D AR (3–5 weeks).**
   - MediaPipe Hand Landmarker in VIDEO mode, run in a Web Worker at about 15 detections per second, drawn at 60 fps with interpolation.
   - For each finger, place the nail between landmarks DIP→TIP (7→8, 11→12 and so on), rotate it along the finger axis, and scale it to the finger width.
   - Draw an alpha-masked shape template (almond, coffin, stiletto…) **extended past the fingertip** by a length ratio for each shape and length. This is how extensions are shown.
   - Smooth jitter with a One Euro filter.
   - Fake chrome and cat-eye with a gradient plus a specular band that moves with hand rotation.
   - Add a pose guide ("palm down, fingers spread"), a snapshot-and-share button and a save-to-My-Designs button.
   - **Fallback:** detect the in-app browser from the user agent (`Instagram`, `FBAN`, `musical_ly` / `Bytedance`). If the camera is blocked, show "Open in browser" (Android: an `intent://` link; iOS: copy-link instructions) and the photo try-on.
3. **v2, segmentation (3–6 months, only if v1 metrics justify it).**
   - Fine-tune a small MobileNet-class nail segmenter on Roboflow nail datasets (check licences) plus our own annotated photos.
   - Run it in the browser with ONNX Runtime Web (WASM, WebGPU where supported) on fingertip crops.
   - This brings accurate cuticle clipping, occlusion, and a Three.js curved mesh with environment-map chrome and a cat-eye shader.
   - The alternative is licensing Perfect Corp, if the quote is affordable.
4. **Privacy (PDPA).**
   - Camera frames are processed on the device and never uploaded.
   - Store derived measurements by default. Photo storage is opt-in, with 30-day retention.
   - Add delete-my-data and a named data protection contact.
   - Get a short legal review before launch.

## Milestones

Assumes about 20 hours a week each. Dates start 2026-12-08.

**Order:** Milestone 1 is everything that changes the website, at zero cost. All business, supplier and spending work moves to Milestones 2 onward, which start only once the website is finished.

### Milestone 1: Build the complete website (weeks 1–16, S$0 spend)

Split into work packages. Each package ships to the free Vercel deployment when it's done.

| WP | Weeks | Website work | Done when |
|---|---|---|---|
| **W0: Clean-up** | 1 | The bug fixes listed below. Deploy to Vercel (free). Add PostHog (free) funnel events. | Type check, lint, build and tests pass. Site is live on `*.vercel.app`. |
| **W1: Backend and accounts** | 2–3 | Supabase free project with the schema above. Email magic-link and Google sign-in. `profiles` with PDPA consent. Move the catalog from [designVariants.ts](../src/data/designVariants.ts) into the `designs` table, keeping local images. Zustand store with persistence so selections survive a refresh. | Sign-up and login work. Selections survive a refresh. |
| **W2: Configurator and cart** | 3–5 | New flow: Design → Shape + Length → 10-finger sizes (or "use my profile") → Finish → add-ons. Live price, "arrives by" estimate, cart, uploads stored in a private Supabase Storage bucket, the cropper and per-finger assignment for uploaded designs. Pages for the Fit Guarantee, aftercare, and privacy / PDPA. | A full order can be put together on a phone. |
| **W3: Checkout and orders (test mode)** | 5–7 | Stripe Checkout in **test mode** (cards + PayNow) via a Supabase Edge Function, signed webhook, `orders` / `order_items` / `order_events`, order confirmation email (Resend free). | Test payment creates an order visible in the account. |
| **W4: Accounts, My Designs, admin** | 7–9 | My Designs (save, favourite, custom uploads, notes for the artist). Order timeline with **proof-photo approve / request change**. One-tap reorder. `/admin` with order queue, status updates, proof upload, **spec-sheet PDF** (client-side, generated in the browser), weekly batch view. | The whole order life cycle can be run from the admin page. |
| **W5: Fit engine and photo try-on** | 9–12 | Photo sizer v1 (tap the card corners, then tap each nail's edges → mm → size, with the curvature correction and borderline spares). Saved sizing profile. Photo try-on using MediaPipe on an uploaded still, rendering uploaded designs. **AI check:** test the Cloudflare Workers AI free tier. Build the generator only if it is free; otherwise relabel it "Coming soon". | Sizer within 1 size on the founders' and friends' hands. Photo try-on works in Instagram's in-app browser. |
| **W6: Live AR try-on v1** | 12–15 | Camera spike on 3 phones, then landmark-based 2D AR with shape and length extensions, One Euro smoothing, fake chrome and cat-eye, in-app browser fallback, snapshot / share / save to My Designs, rendering uploaded designs in real time. | At least 20 fps on a mid-range Android, with the fallback working. |
| **W7: Polish and launch-readiness** | 15–16 | Mobile QA, Lighthouse check, SEO metadata, empty and error states, Playwright end-to-end test of the order flow, a PDPA delete-my-data button. | Website feature-complete and ready to switch Stripe to live. |

### Milestones 2–5: Business (only after the website is done)

| # | When | Business work | Exit gate (metrics) |
|---|---|---|---|
| **M2: Validate** | Weeks 17–20 | 20 customer interviews (Singapore women aged 18–35). Share the live site as a waitlist / pre-order test. Vietnam: 3 studio quotes through the VC contact, 3 timed sample sets, QC rubric. Courier quotes (DHL, VNPost, Ninja Van). HSA check on glue. Buy a domain (the first spend). | ≥ 300 waitlist sign-ups. ≥ 40% of interviewees cite fit or uncertainty. Real cost per set ≤ S$22. **If missed, pivot**: Ready-to-Wear only, or the B2B widget. |
| **M3: Soft launch** | Weeks 20–24 | Switch Stripe to live. Run weekly Vietnam batches. First creator seeding (product only). Fit Guarantee live. | First 50 paid orders. Remake rate ≤ 5%. Proof approval ≥ 90% on the first try. |
| **M4: Growth and margin** | Weeks 24–32 | Ready-to-Wear tier (batch stock), add-on kits, creator affiliate codes, referrals, subscription pilot, bridal packages. Malaysia shipping test. | Blended CAC ≤ S$25. Contribution ≥ 50%. Month-on-month growth ≥ 15%. |
| **M5: Scale bets** | Months 8–12 | Studio portal; B2B widget beta with 20 indie sellers; paid AI generator if the free one is missing or limiting; segmentation AR v2 or a Perfect Corp licence; Southeast Asia expansion. | ≥ 5 paying B2B pilots, or LTV/CAC ≥ 3 to justify fundraising. |

### W0 bug fixes

Applied first, as the first work package of Milestone 1.

1. **Type errors.** [Index.tsx](../src/pages/Index.tsx) lines 16 and 38 initialise `{shape, size: "M"}`, but `NailOptions` needs `sizes` (TS2353). Fix: initialise `sizes` for all 5 fingers as empty strings.
2. **Description box wipes the selection.** [DesignStudio.tsx](../src/components/DesignStudio.tsx) calls `onSelect` with `image: ""` on every keystroke, so the order summary shows a broken image. Fix: keep the prompt in local state and pass it only when Generate is pressed.
3. **AI generation is mocked.** "Generate Design" ignores the prompt, and "Re-prompt" does nothing. Fix: no paid AI. Keep the description as a "note for your nail artist" attached to the order, and relabel the button "AI designs: coming soon" until the free-tier check in W5.
4. **Clearing an upload leaves it selected.** `clearCustom` doesn't clear the selected design. Fix: also clear the selection. Revoke the temporary image link to avoid a memory leak.
5. **Order can go through incomplete.** "Place Order" goes through with no sizes. Fix: disable it until all fingers have a size, and show what's missing.
6. **No price or total.** Fix: show a price for the set, the add-on and the total.
7. **Wrong delivery promise.** "Delivered … 3–5 business days" is impossible with production in Vietnam. Fix: change it to an honest estimate ("Handmade to order · ships in ~2 weeks").
8. **Lint errors.** Fix the 2 errors in [command.tsx](../src/components/ui/command.tsx) line 24 and [textarea.tsx](../src/components/ui/textarea.tsx) line 5 (empty interface becomes a `type` alias).
9. *(Milestone 2, not now)* Selections are lost on refresh. Uploaded images exist only in the browser, so they can never reach a nail tech.

## Verification

- **Code checks:** `npx tsc --noEmit -p tsconfig.app.json` reports 0 errors, `npm run lint` reports 0 errors, `npm run build` passes, and `npm test` passes.
- **Manual run:** run `npm run dev` and click through the flow, checking:
  - a catalog design reaches the summary with its image;
  - typing a description no longer breaks the image;
  - Place Order stays disabled until sizes are complete;
  - the total is correct.
- **Later milestones:**
  - Vitest unit tests for `sizeChart`, `homography`, `oneEuroFilter` and `nailGeometry`.
  - Playwright end-to-end test of configurator → Stripe test-mode checkout → webhook → order in the account.
  - A device test matrix for the AR work.
  - Sizer accuracy checked against calipers on 20 hands.
  - Weekly review of the PostHog funnel against each milestone's gate.

## Open decisions

- **Backend: Supabase vs Shopify.** Supabase is chosen. Shopify is not planned.
- **Free AI tier.** Is the Cloudflare Workers AI free tier viable for the AI inspo-to-design feature? Checked in W5. If not, the feature stays "Coming soon".
- **In-app browser camera support.** Does the camera work in the Instagram and TikTok in-app browsers? Checked in W6. If blocked, the "Open in browser" fallback and photo try-on are used.
