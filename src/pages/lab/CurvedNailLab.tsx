import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import PageShell from "@/components/layout/PageShell";
import { Switch } from "@/components/ui/switch";
import { getHandLandmarker, toDetectedHands, type DetectedHand } from "@/features/vision/handLandmarker";
import { computeNailPlacements, type NailPlacement } from "@/features/vision/nailGeometry";
import { drawNails, preloadArt } from "@/features/vision/renderer2d";
import { shapes } from "@/data/nailOptions";
import { loadOpenCV, type CV } from "@/features/nailpaint/opencv";
import { imageToRgbMat } from "@/features/nailpaint/segment";
import { type DesignAtlas } from "@/features/nailpaint/atlas";
import { resolveDesignAtlas, type DesignAtlasBranch } from "@/features/nailpaint/resolveAtlas";
import { paintCurvedHand } from "@/features/nailpaint/curvedRenderer";
import { fileToDataUrl, loadImage } from "@/lib/image";
import { FINGERS, type NailShape } from "@/types/nails";

// Lab: compares today's live-AR art mapping (a flat centre-crop of the whole
// design image, as in renderer2d.ts) against a curvature-aware per-nail
// design atlas (atlas.ts + curvedRenderer.ts) on the same NailPlacement
// geometry that live try-on uses. Classic computer vision only -- no
// generative AI, and this page never claims real 3D reconstruction: the
// "curved" mode is a parametric cylindrical-cross-section approximation
// (see curvature.ts). Uploaded photos only; this prototype does not drive
// the webcam (see docs/AR_DESIGN_TRANSFER.md for why).

interface Loaded {
  img: ImageData;
  mat: CV;
  dataUrl: string;
  hands: DetectedHand[];
}

const MAX_DIM = 1200;

const toImageData = async (dataUrl: string): Promise<ImageData> => {
  const el = await loadImage(dataUrl);
  const k = Math.min(1, MAX_DIM / Math.max(el.naturalWidth, el.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(el.naturalWidth * k);
  canvas.height = Math.round(el.naturalHeight * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
};

const detectHands = async (img: ImageData): Promise<DetectedHand[]> => {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")?.putImageData(img, 0, 0);
  const landmarker = await getHandLandmarker("IMAGE");
  return toDetectedHands(landmarker.detect(canvas));
};

const CurvedNailLab = () => {
  const [design, setDesign] = useState<Loaded | null>(null);
  const [atlas, setAtlas] = useState<DesignAtlas>({});
  const [branch, setBranch] = useState<DesignAtlasBranch | null>(null);
  const [hand, setHand] = useState<Loaded | null>(null);
  const [placements, setPlacements] = useState<NailPlacement[]>([]);
  const [shape, setShape] = useState<NailShape>("almond");
  const [mode, setMode] = useState<"flat" | "curved">("curved");
  const [curvature, setCurvature] = useState(0.6);
  const [shading, setShading] = useState(0.85);
  const [busy, setBusy] = useState<string | null>(null);
  const [cost, setCost] = useState<{ ms: number; nails: number } | null>(null);
  const canvasEl = useRef<HTMLCanvasElement>(null);

  const atlasCoverage = useMemo(() => FINGERS.filter((f) => atlas[f]).length, [atlas]);

  /**
   * Resolves the atlas for the current `design` with `resolveAtlas.ts`'s
   * `resolveDesignAtlas`: Branch A (segment a detected hand) when the
   * design photo has one, Branch B (synthesise a NailRegion from `shape`)
   * when it doesn't -- see docs/AR_DESIGN_TRANSFER.md. Always records which
   * branch ran, so the UI never shows a synthesised (lower-fidelity) atlas
   * without saying so.
   */
  const runResolve = async (loaded: Loaded, cv: CV, forShape: NailShape) => {
    const art = { image: loaded.dataUrl };
    const loadFingerImage = async (url: string) => (url === loaded.dataUrl ? loaded.img : toImageData(url));
    const resolved = await resolveDesignAtlas(cv, loaded.mat, loaded.img, loaded.hands, art, forShape, loadFingerImage);
    setAtlas(resolved.atlas);
    setBranch(resolved.branch);
    const covered = resolved.coverage.length;
    if (resolved.branch === "detected-hand" && covered < 5) {
      toast.message(`Built a design texture for ${covered}/5 fingers (the rest weren't found cleanly).`);
    } else if (resolved.branch === "synthetic-shape") {
      toast.message(
        covered === 5
          ? `No hand found in the design photo -- synthesised a "${forShape}" nail silhouette for all 5 fingers instead.`
          : `No hand found in the design photo -- synthesised a "${forShape}" nail silhouette for ${covered}/5 fingers.`,
      );
    }
    return resolved;
  };

  const loadDesign = async (file: File) => {
    setBusy("Reading the design photo…");
    try {
      const dataUrl = await fileToDataUrl(file, 1600, 0.92);
      const img = await toImageData(dataUrl);
      const { cv } = await loadOpenCV();
      const mat = imageToRgbMat(cv, img);
      const hands = await detectHands(img).catch(() => []);
      design?.mat.delete();
      const loaded: Loaded = { img, mat, dataUrl, hands };
      setDesign(loaded);
      await runResolve(loaded, cv, shape);
      await preloadArt({ image: dataUrl }).catch(() => undefined);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong reading that photo.");
    } finally {
      setBusy(null);
    }
  };

  // Branch B's synthesised mask depends on the chosen shape; Branch A
  // (a real segmented nail) does not, so only re-resolve when a synthetic
  // atlas is showing and the shape changes under it.
  useEffect(() => {
    if (!design || branch !== "synthetic-shape") return;
    void (async () => {
      try {
        const { cv } = await loadOpenCV();
        await runResolve(design, cv, shape);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Something went wrong re-building the design atlas.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  const loadHand = async (file: File) => {
    setBusy("Finding your nails…");
    try {
      const dataUrl = await fileToDataUrl(file, 1600, 0.92);
      const img = await toImageData(dataUrl);
      const { cv } = await loadOpenCV();
      const mat = imageToRgbMat(cv, img);
      const hands = await detectHands(img).catch(() => []);
      hand?.mat.delete();
      setHand({ img, mat, dataUrl, hands });
      if (hands.length === 0) {
        setPlacements([]);
        toast.error("No hand found. Use a photo of the back of your hand, fingers spread, in good light.");
        return;
      }
      const h = hands[0];
      const placed = computeNailPlacements(h.landmarks, { width: img.width, height: img.height }, {
        length: "medium",
        shape,
        handedness: h.handedness,
        handednessScore: h.score,
      });
      setPlacements(placed.nails);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong reading that photo.");
    } finally {
      setBusy(null);
    }
  };

  // Recompute placements if the shape changes (extension length depends on shape).
  useEffect(() => {
    if (!hand || hand.hands.length === 0) return;
    const h = hand.hands[0];
    const placed = computeNailPlacements(h.landmarks, { width: hand.img.width, height: hand.img.height }, {
      length: "medium",
      shape,
      handedness: h.handedness,
      handednessScore: h.score,
    });
    setPlacements(placed.nails);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  useEffect(() => {
    const canvas = canvasEl.current;
    if (!canvas || !hand) return;
    canvas.width = hand.img.width;
    canvas.height = hand.img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (mode === "flat") {
      ctx.putImageData(hand.img, 0, 0);
      const art = design ? { image: design.dataUrl } : null;
      const t0 = performance.now();
      drawNails(ctx, placements, { art, shape, finish: "glossy", artFit: "center-crop" });
      setCost({ ms: performance.now() - t0, nails: placements.length });
      return;
    }

    const t0 = performance.now();
    const painted = paintCurvedHand(
      hand.img,
      placements.map((p) => ({ placement: p, texture: atlas[p.finger]?.texture ?? null })),
      { shape, curvature, shading },
    );
    setCost({ ms: performance.now() - t0, nails: placements.filter((p) => atlas[p.finger]).length });
    ctx.putImageData(painted, 0, 0);
  }, [hand, placements, atlas, design, mode, shape, curvature, shading]);

  const fileInput = (label: string, onPick: (f: File) => void, testId: string) => (
    <label className="inline-flex items-center gap-2 gradient-coral text-primary-foreground font-body font-semibold px-5 py-2.5 rounded-full cursor-pointer">
      {label}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        data-testid={testId}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onPick(f);
        }}
      />
    </label>
  );

  return (
    <PageShell
      eyebrow="Prototype"
      title="Curved nail mapping"
      intro="Upload a design photo (nails already wearing it, or flat catalogue art with no hand in it) and a photo of your own hand. Compare today's flat centre-crop against a curvature-aware per-nail mapping that keeps your nails' own highlights and shadows. Runs on your device with classic computer vision; nothing is uploaded."
      width="wide"
    >
      {busy && (
        <p className="flex items-center gap-2 font-body text-sm mb-4" role="status">
          <Loader2 className="w-4 h-4 animate-spin" /> {busy}
        </p>
      )}
      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <section className="glass-card rounded-3xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold">1. Design</h2>
            {fileInput(design ? "Change photo" : "Upload design photo", loadDesign, "design-file")}
          </div>
          {design ? (
            <>
              <img src={design.dataUrl} alt="Uploaded design" className="w-full h-auto rounded-2xl max-h-[40vh] object-contain" />
              <p className="text-sm font-body text-muted-foreground" data-testid="atlas-coverage">
                Design atlas built for {atlasCoverage}/5 fingers.
              </p>
              {branch && (
                <p
                  className={`text-sm font-body font-semibold ${branch === "synthetic-shape" ? "text-amber-600" : "text-emerald-600"}`}
                  data-testid="atlas-branch"
                >
                  {branch === "detected-hand"
                    ? "Branch A: real nails detected and segmented from this photo."
                    : `Branch B: no hand detected -- synthesised from the "${shape}" shape (flat art; lower fidelity than a real segmented nail).`}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground font-body">
              A photo of nails wearing the design (fingers spread), or flat catalogue art with no hand in it.
            </p>
          )}
        </section>

        <section className="glass-card rounded-3xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold">2. Your hand</h2>
            {fileInput(hand ? "Change photo" : "Upload hand photo", loadHand, "hand-file")}
          </div>
          {hand ? (
            <canvas ref={canvasEl} data-testid="result-canvas" className="w-full h-auto rounded-2xl" />
          ) : (
            <p className="text-sm text-muted-foreground font-body">Back of the hand to the camera, fingers spread, good light.</p>
          )}
        </section>
      </div>

      {hand && (
        <section className="glass-card rounded-3xl p-5 mt-6 space-y-4">
          <div className="flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2 text-sm font-body" data-testid="mode-toggle">
              <Switch checked={mode === "curved"} onCheckedChange={(v) => setMode(v ? "curved" : "flat")} />
              {mode === "curved" ? "Curvature-aware mapping (new)" : "Flat centre-crop (today's live try-on)"}
            </label>
            {cost && (
              <p className="text-xs font-mono text-muted-foreground" data-testid="cost-readout">
                {cost.ms.toFixed(2)} ms for {cost.nails} nail{cost.nails === 1 ? "" : "s"}
              </p>
            )}
          </div>

          {mode === "curved" && (
            <div className="flex flex-wrap gap-6">
              <label className="text-sm font-body space-y-1 w-48">
                <span className="block font-semibold">Curvature: {curvature.toFixed(2)}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={curvature}
                  onChange={(e) => setCurvature(Number(e.target.value))}
                  className="w-full"
                  data-testid="curvature-slider"
                />
              </label>
              <label className="text-sm font-body space-y-1 w-48">
                <span className="block font-semibold">Shading from your nail: {shading.toFixed(2)}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={shading}
                  onChange={(e) => setShading(Number(e.target.value))}
                  className="w-full"
                  data-testid="shading-slider"
                />
              </label>
            </div>
          )}

          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-sm font-body font-semibold mr-1">Shape</span>
            {shapes.map((s) => (
              <button
                key={s.id}
                onClick={() => setShape(s.id)}
                className={`px-3 py-1.5 rounded-full text-sm font-body border-2 ${shape === s.id ? "border-primary bg-primary/10" : "border-border"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="text-xs font-body text-muted-foreground max-w-prose">
            "Curvature-aware" is a parametric cylindrical cross-section approximation (see docs/AR_DESIGN_TRANSFER.md) -- not real 3D
            reconstruction or depth sensing. It foreshortens the design towards the nail's edges and lets your own nail's highlights and
            shadows show through, instead of pasting a flat crop on top.
          </p>
        </section>
      )}
    </PageShell>
  );
};

export default CurvedNailLab;
