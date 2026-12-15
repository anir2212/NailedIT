import { useEffect, useRef, useState } from "react";
import { Download, FlipVertical2, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import PageShell from "@/components/layout/PageShell";
import { Switch } from "@/components/ui/switch";
import { getHandLandmarker, toDetectedHands, type DetectedHand } from "@/features/vision/handLandmarker";
import { computeNailPlacements } from "@/features/vision/nailGeometry";
import { shapes } from "@/data/nailOptions";
import { loadOpenCV, type CV } from "@/features/nailpaint/opencv";
import { imageToRgbMat, segmentNail, segmentNailFromTaps, type NailPrior, type NailRegion } from "@/features/nailpaint/segment";
import { extractSwatch, swatchToCanvas, type Swatch } from "@/features/nailpaint/swatch";
import { paintHand, type PaintLength } from "@/features/nailpaint/paint";
import { add, scale, type Vec } from "@/features/nailpaint/geometry";
import { fileToDataUrl, loadImage } from "@/lib/image";
import { FINGERS, type Finger, type NailShape } from "@/types/nails";
import { cn } from "@/lib/utils";

// Prototype: paint designs from an inspiration photo onto a photo of the
// customer's own nails, using classic computer vision (no generative AI).

interface Loaded {
  img: ImageData;
  mat: CV;
  hands: DetectedHand[];
}

interface SwatchEntry {
  swatch: Swatch;
  region: NailRegion;
  preview: string;
}

const MAX_DIM = 1400;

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

const drawOutline = (ctx: CanvasRenderingContext2D, region: NailRegion, color: string) => {
  const { x0, y0, w, h, data } = region.mask;
  ctx.fillStyle = color;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (data[i] && (!data[i - 1] || !data[i + 1] || !data[i - w] || !data[i + w])) ctx.fillRect(x + x0 - 1, y + y0 - 1, 2, 2);
    }
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(region.cuticle.x, region.cuticle.y);
  ctx.lineTo(region.tip.x, region.tip.y);
  ctx.stroke();
};

const flipRegion = (r: NailRegion): NailRegion => ({ ...r, u: scale(r.u, -1), cuticle: r.tip, tip: r.cuticle });

const NailPaintLab = () => {
  const [hand, setHand] = useState<Loaded | null>(null);
  const [regions, setRegions] = useState<Partial<Record<Finger, NailRegion>>>({});
  const [priors, setPriors] = useState<NailPrior[]>([]);
  const [pendingBase, setPendingBase] = useState<Vec | null>(null);
  const [inspo, setInspo] = useState<Loaded | null>(null);
  const [swatches, setSwatches] = useState<SwatchEntry[]>([]);
  const [assign, setAssign] = useState<Partial<Record<Finger, string>>>({});
  const [length, setLength] = useState<PaintLength>("natural");
  const [shape, setShape] = useState<NailShape>("almond");
  const [outlines, setOutlines] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [handCanvasEl, inspoCanvasEl] = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];

  const loadPhoto = async (file: File, kind: "hand" | "inspo") => {
    setBusy(kind === "hand" ? "Finding your nails…" : "Loading inspiration…");
    try {
      const img = await fileToDataUrl(file, 2000, 0.92).then(toImageData);
      const { cv } = await loadOpenCV();
      const hands = await detectHands(img).catch(() => []);
      const mat = imageToRgbMat(cv, img);
      if (kind === "inspo") {
        inspo?.mat.delete();
        setInspo({ img, mat, hands });
        setSwatches([]);
        setAssign({});
        setPendingBase(null);
        return;
      }
      hand?.mat.delete();
      setHand({ img, mat, hands });
      if (hands.length === 0) {
        setRegions({});
        toast.error("No hand found. Use a photo of the back of your hand, fingers spread, in good light.");
        return;
      }
      const h = hands[0];
      const placed = computeNailPlacements(h.landmarks, { width: img.width, height: img.height }, {
        length: "short",
        handedness: h.handedness,
        handednessScore: h.score,
      });
      const next: Partial<Record<Finger, NailRegion>> = {};
      const nextPriors: NailPrior[] = [];
      for (const nail of placed.nails) {
        const dir = { x: Math.cos(nail.angle), y: Math.sin(nail.angle) };
        // Cover the whole nail plate (incl. the free edge), not just the nail bed.
        const prior = {
          cuticle: add(nail.cuticle, scale(dir, -nail.baseLength * 0.05)),
          tip: add(nail.cuticle, scale(dir, nail.baseLength * 1.3)),
          width: nail.width,
        };
        nextPriors.push(prior);
        next[nail.finger] = segmentNail(cv, mat, prior);
      }
      setPriors(nextPriors);
      setRegions(next);
      const fallbacks = Object.values(next).filter((r) => r?.method === "fallback").length;
      if (fallbacks) toast.message(`${fallbacks} nail(s) couldn't be outlined exactly; using an estimate.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  const tapInspo = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!inspo) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const p = {
      x: ((e.clientX - rect.left) / rect.width) * inspo.img.width,
      y: ((e.clientY - rect.top) / rect.height) * inspo.img.height,
    };
    if (!pendingBase) {
      setPendingBase(p);
      return;
    }
    const base = pendingBase;
    setPendingBase(null);
    setBusy("Cutting out that nail…");
    try {
      const { cv } = await loadOpenCV();
      const region = segmentNailFromTaps(cv, inspo.mat, base, p);
      const id = crypto.randomUUID();
      const swatch = extractSwatch(inspo.img, region, id);
      const entry = { swatch, region, preview: swatchToCanvas(swatch).toDataURL() };
      setSwatches((s) => [...s, entry]);
      // The first design goes on every nail; reassign below.
      if (swatches.length === 0) setAssign(Object.fromEntries(FINGERS.map((f) => [f, id])));
    } finally {
      setBusy(null);
    }
  };

  const flipSwatch = (id: string) => {
    if (!inspo) return;
    setSwatches((list) =>
      list.map((s) => {
        if (s.swatch.id !== id) return s;
        const region = flipRegion(s.region);
        const swatch = extractSwatch(inspo.img, region, id);
        return { swatch, region, preview: swatchToCanvas(swatch).toDataURL() };
      }),
    );
  };

  // Draw hand result.
  useEffect(() => {
    const canvas = handCanvasEl.current;
    if (!canvas || !hand) return;
    canvas.width = hand.img.width;
    canvas.height = hand.img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const byId = new Map(swatches.map((s) => [s.swatch.id, s.swatch]));
    const nails = FINGERS.filter((f) => regions[f]).map((f) => ({
      region: regions[f] as NailRegion,
      swatch: (assign[f] && byId.get(assign[f] as string)) || null,
    }));
    ctx.putImageData(paintHand(hand.img, nails, { length, shape }), 0, 0);
    if (outlines) {
      for (const n of nails) drawOutline(ctx, n.region, n.region.method === "grabcut" ? "#22c55e" : "#f59e0b");
      ctx.strokeStyle = "#3b82f6";
      ctx.lineWidth = 1.5;
      for (const pr of priors) {
        const ang = Math.atan2(pr.tip.y - pr.cuticle.y, pr.tip.x - pr.cuticle.x);
        const c = scale(add(pr.cuticle, pr.tip), 0.5);
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, Math.hypot(pr.tip.x - pr.cuticle.x, pr.tip.y - pr.cuticle.y) / 2, pr.width / 2, ang, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }, [hand, regions, priors, swatches, assign, length, shape, outlines, handCanvasEl]);

  // Draw inspiration with cut-out outlines.
  useEffect(() => {
    const canvas = inspoCanvasEl.current;
    if (!canvas || !inspo) return;
    canvas.width = inspo.img.width;
    canvas.height = inspo.img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(inspo.img, 0, 0);
    ctx.lineWidth = 3;
    for (const s of swatches) drawOutline(ctx, s.region, "#22c55e");
    if (pendingBase) {
      ctx.fillStyle = "#3b82f6";
      ctx.beginPath();
      ctx.arc(pendingBase.x, pendingBase.y, Math.max(5, inspo.img.width / 120), 0, Math.PI * 2);
      ctx.fill();
    }
  }, [inspo, swatches, pendingBase, inspoCanvasEl]);

  const download = () => {
    const url = handCanvasEl.current?.toDataURL("image/jpeg", 0.92);
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = "nailedit-painted.jpg";
    a.click();
  };

  const fileInput = (kind: "hand" | "inspo", label: string) => (
    <label className="inline-flex items-center gap-2 gradient-coral text-primary-foreground font-body font-semibold px-5 py-2.5 rounded-full cursor-pointer">
      {label}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        data-testid={`${kind}-file`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void loadPhoto(f, kind);
        }}
      />
    </label>
  );

  return (
    <PageShell
      eyebrow="Prototype"
      title="Paint my nails"
      intro="Upload a photo of the back of your hand, then an inspiration photo, and tap the base and tip of each nail you like in it. Runs on your device with classic computer vision; nothing is uploaded."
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
            <h2 className="font-display text-xl font-bold">1. Your hand</h2>
            {fileInput("hand", hand ? "Change photo" : "Upload hand photo")}
          </div>
          {hand ? (
            <canvas ref={handCanvasEl} data-testid="hand-canvas" className="w-full h-auto rounded-2xl" />
          ) : (
            <p className="text-sm text-muted-foreground font-body">Back of the hand to the camera, fingers spread, good light.</p>
          )}
          {hand && (
            <div className="flex flex-wrap gap-3 items-center">
              <label className="flex items-center gap-2 text-sm font-body">
                <Switch checked={outlines} onCheckedChange={setOutlines} /> Show detected outlines
              </label>
              <button onClick={download} className="inline-flex items-center gap-1.5 text-sm font-body font-semibold border border-border px-4 py-2 rounded-full">
                <Download className="w-4 h-4" /> Download
              </button>
            </div>
          )}
        </section>

        <section className="glass-card rounded-3xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold">2. Inspiration</h2>
            {fileInput("inspo", inspo ? "Change photo" : "Upload inspiration")}
          </div>
          {inspo ? (
            <>
              <p className="text-sm font-body text-muted-foreground">
                {pendingBase ? "Now tap the tip of that nail." : "For each nail you like: tap the base of the nail (by the cuticle), then its tip."}
              </p>
              <canvas
                ref={inspoCanvasEl}
                data-testid="inspo-canvas"
                onClick={tapInspo}
                className="w-full h-auto max-h-[70vh] object-contain rounded-2xl cursor-crosshair"
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground font-body">A Pinterest or Instagram screenshot works.</p>
          )}
        </section>
      </div>

      {swatches.length > 0 && (
        <section className="glass-card rounded-3xl p-5 mt-6 space-y-5">
          <h2 className="font-display text-xl font-bold">3. Put designs on fingers</h2>
          <div className="flex flex-wrap gap-4" data-testid="swatches">
            {swatches.map((s, i) => (
              <figure key={s.swatch.id} className="flex flex-col items-center gap-1">
                <img src={s.preview} alt={`Design ${i + 1}`} className="w-12 h-20 object-cover rounded-lg border border-border" />
                <figcaption className="text-xs font-body">
                  #{i + 1} {s.swatch.kind === "art" ? "art" : s.swatch.sparkle > 0.2 ? "glitter" : "solid"}
                </figcaption>
                <div className="flex gap-1">
                  <button onClick={() => flipSwatch(s.swatch.id)} aria-label="Flip design" className="p-1 rounded hover:bg-primary/10">
                    <FlipVertical2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setSwatches((l) => l.filter((x) => x.swatch.id !== s.swatch.id))}
                    aria-label="Remove design"
                    className="p-1 rounded hover:bg-destructive/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </figure>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {FINGERS.map((f) => (
              <label key={f} className="text-sm font-body space-y-1">
                <span className="block font-semibold">{f}</span>
                <select
                  className="w-full border border-border rounded-lg px-2 py-1.5 bg-background"
                  value={assign[f] ?? ""}
                  data-testid={`assign-${f}`}
                  onChange={(e) => setAssign((a) => ({ ...a, [f]: e.target.value || undefined }))}
                >
                  <option value="">Bare</option>
                  {swatches.map((s, i) => (
                    <option key={s.swatch.id} value={s.swatch.id}>
                      Design #{i + 1}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-sm font-body font-semibold mr-1">Length</span>
            {(["natural", "short", "medium", "long"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLength(l)}
                className={cn("px-3 py-1.5 rounded-full text-sm font-body border-2 capitalize", length === l ? "border-primary bg-primary/10" : "border-border")}
              >
                {l === "natural" ? "My nails" : l}
              </button>
            ))}
          </div>
          {length !== "natural" && (
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-sm font-body font-semibold mr-1">Shape</span>
              {shapes.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setShape(s.id)}
                  className={cn("px-3 py-1.5 rounded-full text-sm font-body border-2", shape === s.id ? "border-primary bg-primary/10" : "border-border")}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </PageShell>
  );
};

export default NailPaintLab;
