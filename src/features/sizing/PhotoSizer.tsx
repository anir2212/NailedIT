import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, RotateCcw, Undo2, X, AlertTriangle } from "lucide-react";
import type { Finger, Hand, HandSizes, SpareSize } from "@/types/nails";
import { FINGERS, emptyHandSizes } from "@/types/nails";
import { cardToMmHomography, checkCardQuad, mmDistance, orderCorners, type Pt } from "./homography";
import { widthToSize, type SizeResult } from "./sizeChart";

export interface PhotoSizerResult {
  hand: Hand;
  sizes: HandSizes;
  widthsMm: Record<Finger, number>;
  spares: SpareSize[];
}

export interface PhotoSizerProps {
  hand?: Hand;
  onComplete: (result: PhotoSizerResult) => void;
  onCancel?: () => void;
}

type Step = "intro" | "photo" | "corners" | "nails" | "results";

const LOUPE = 104; // css px
const ZOOM = 4;
const MARK = "hsl(350 80% 55%)";
const ACCENT = "hsl(160 80% 40%)";

const btnPrimary =
  "gradient-coral text-primary-foreground rounded-full px-6 py-3 font-body font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-2";
const btnGhost =
  "rounded-full px-5 py-3 font-body font-medium border border-border text-foreground inline-flex items-center justify-center gap-2 disabled:opacity-40";

const PhotoSizer = ({ hand = "right", onComplete, onCancel }: PhotoSizerProps) => {
  const [step, setStep] = useState<Step>("intro");
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [corners, setCorners] = useState<Pt[]>([]);
  const [nailPts, setNailPts] = useState<Pt[]>([]); // 2 per finger, in FINGERS order
  const [boxW, setBoxW] = useState(320);
  const [cursor, setCursor] = useState<{ cx: number; cy: number; ix: number; iy: number } | null>(null);
  const [error, setError] = useState("");

  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);

  // Revoke object URL when the image changes/unmounts.
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    const el = new Image();
    el.onload = () => {
      setImg(el);
      setCorners([]);
      setNailPts([]);
      setError("");
      setStep("corners");
    };
    el.onerror = () => setError("That file could not be read as an image. Please try another photo.");
    el.src = url;
  };

  const interactive = step === "corners" || step === "nails";

  // Track container width.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !interactive) return;
    const update = () => setBoxW(Math.max(200, el.clientWidth));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [interactive]);

  const boxH = img ? Math.round((boxW * img.naturalHeight) / img.naturalWidth) : 0;

  // Homography (null until valid corners are present).
  const quad = useMemo(() => (corners.length === 4 ? checkCardQuad(orderCorners(corners)) : null), [corners]);
  const H = useMemo(() => (corners.length === 4 && quad?.ok ? cardToMmHomography(corners) : null), [corners, quad]);

  const fingerIdx = Math.min(FINGERS.length - 1, Math.floor(nailPts.length / 2));
  const side = nailPts.length % 2 === 0 ? "LEFT" : "RIGHT";

  const widths = useMemo(() => {
    if (!H) return [] as (number | null)[];
    return FINGERS.map((_, i) => (nailPts.length >= i * 2 + 2 ? mmDistance(H, nailPts[i * 2], nailPts[i * 2 + 1]) : null));
  }, [H, nailPts]);

  // Draw main canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !img || !interactive) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(boxW * dpr);
    canvas.height = Math.round(boxH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(img, 0, 0, boxW, boxH);
    const k = boxW / img.naturalWidth;
    const toC = (p: Pt) => ({ x: p.x * k, y: p.y * k });
    const dot = (p: Pt, color: string, label?: string) => {
      const c = toC(p);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(c.x - 8, c.y);
      ctx.lineTo(c.x + 8, c.y);
      ctx.moveTo(c.x, c.y - 8);
      ctx.lineTo(c.x, c.y + 8);
      ctx.stroke();
      if (label) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(c.x + 10, c.y - 10, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, c.x + 10, c.y - 10);
      }
    };
    corners.forEach((p, i) => dot(p, MARK, String(i + 1)));
    if (corners.length === 4) {
      const o = orderCorners(corners).map(toC);
      ctx.strokeStyle = MARK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      o.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
      ctx.closePath();
      ctx.stroke();
    }
    for (let i = 0; i < nailPts.length; i++) dot(nailPts[i], ACCENT);
    widths.forEach((w, i) => {
      if (w === null) return;
      const a = toC(nailPts[i * 2]);
      const b = toC(nailPts[i * 2 + 1]);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      const text = `${w.toFixed(1)} mm`;
      ctx.font = "bold 12px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 14;
      const tw = ctx.measureText(text).width + 8;
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.fillRect(mx - tw / 2, my - 9, tw, 18);
      ctx.fillStyle = "#fff";
      ctx.fillText(text, mx, my);
    });
  }, [img, boxW, boxH, corners, nailPts, widths, interactive]);

  // Draw loupe.
  useEffect(() => {
    const lc = loupeRef.current;
    if (!lc || !img || !cursor) return;
    const dpr = window.devicePixelRatio || 1;
    lc.width = LOUPE * dpr;
    lc.height = LOUPE * dpr;
    const ctx = lc.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const srcSize = (LOUPE / ZOOM) * (img.naturalWidth / boxW);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, LOUPE, LOUPE);
    ctx.drawImage(img, cursor.ix - srcSize / 2, cursor.iy - srcSize / 2, srcSize, srcSize, 0, 0, LOUPE, LOUPE);
    ctx.strokeStyle = MARK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LOUPE / 2, 0);
    ctx.lineTo(LOUPE / 2, LOUPE);
    ctx.moveTo(0, LOUPE / 2);
    ctx.lineTo(LOUPE, LOUPE / 2);
    ctx.stroke();
  }, [cursor, img, boxW]);

  /** Pointer event -> css position within canvas and image pixel coords. */
  const locate = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas || !img) return null;
      const r = canvas.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      // Account for CSS scaling: rect size may differ from the intrinsic css size.
      const ix = (cx / r.width) * img.naturalWidth;
      const iy = (cy / r.height) * img.naturalHeight;
      return {
        cx,
        cy,
        ix: Math.min(img.naturalWidth, Math.max(0, ix)),
        iy: Math.min(img.naturalHeight, Math.max(0, iy)),
      };
    },
    [img],
  );

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setCursor(locate(e));
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (cursor) setCursor(locate(e));
  };
  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = locate(e);
    setCursor(null);
    if (!p) return;
    const pt = { x: p.ix, y: p.iy };
    if (step === "corners" && corners.length < 4) setCorners((c) => [...c, pt]);
    else if (step === "nails" && H && nailPts.length < FINGERS.length * 2) {
      const next = [...nailPts, pt];
      setNailPts(next);
      if (next.length === FINGERS.length * 2) setStep("results");
    }
  };

  const undo = () => {
    if (step === "corners") setCorners((c) => c.slice(0, -1));
    else if (step === "nails") {
      if (nailPts.length === 0) setStep("corners");
      else setNailPts((p) => p.slice(0, -1));
    }
  };

  const retake = () => {
    setImg(null);
    setCorners([]);
    setNailPts([]);
    setError("");
    setStep("photo");
  };

  const results = useMemo(() => {
    if (step !== "results") return null;
    const w = {} as Record<Finger, number>;
    const r = {} as Record<Finger, SizeResult>;
    FINGERS.forEach((f, i) => {
      w[f] = widths[i] ?? 0;
      r[f] = widthToSize(w[f]);
    });
    return { w, r };
  }, [step, widths]);

  const finish = () => {
    if (!results) return;
    const sizes = emptyHandSizes();
    const spares: SpareSize[] = [];
    FINGERS.forEach((f) => {
      sizes[f] = results.r[f].size;
      const sp = results.r[f].spare;
      if (results.r[f].borderline && sp) spares.push({ hand, finger: f, size: sp });
    });
    onComplete({ hand, sizes, widthsMm: results.w, spares });
  };

  const finger = FINGERS[fingerIdx];
  const loupeStyle = cursor
    ? {
        width: LOUPE,
        height: LOUPE,
        left: Math.min(Math.max(cursor.cx - LOUPE / 2, 0), boxW - LOUPE),
        top: cursor.cy - LOUPE - 36 >= 0 ? cursor.cy - LOUPE - 36 : cursor.cy + 36,
      }
    : undefined;

  return (
    <div className="glass-card rounded-2xl p-5 sm:p-8 max-w-2xl mx-auto font-body">
      <div className="flex items-start justify-between gap-3 mb-4">
        <h3 className="font-display text-2xl text-foreground">Size your {hand} hand with a photo</h3>
        {onCancel && (
          <button type="button" onClick={onCancel} aria-label="Cancel" className="text-muted-foreground p-1">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {step === "intro" && (
        <div className="space-y-5">
          <svg viewBox="0 0 320 170" className="w-full max-w-sm mx-auto" role="img" aria-label="Hand flat on a table beside a bank card, phone held directly above">
            <rect x="0" y="0" width="320" height="170" rx="12" fill="hsl(var(--muted))" />
            <rect x="200" y="85" width="90" height="57" rx="6" fill="#fff" stroke="hsl(var(--primary))" strokeWidth="2" />
            <rect x="200" y="97" width="90" height="10" fill="hsl(var(--primary))" opacity="0.4" />
            <text x="245" y="130" textAnchor="middle" fontSize="9" fill="#666">bank card</text>
            <rect x="60" y="95" width="80" height="55" rx="14" fill="hsl(var(--primary))" opacity="0.25" />
            {[0, 1, 2, 3, 4].map((i) => (
              <rect key={i} x={62 + i * 15} y={52 + Math.abs(2 - i) * 6} width="11" height="50" rx="5.5" fill="hsl(var(--primary))" opacity="0.25" />
            ))}
            <text x="100" y="165" textAnchor="middle" fontSize="9" fill="#666">hand flat</text>
            <rect x="130" y="8" width="26" height="40" rx="5" fill="#333" />
            <line x1="143" y1="50" x2="143" y2="75" stroke="#333" strokeDasharray="3 3" />
            <circle cx="190" cy="26" r="9" fill="#f5c542" />
            <text x="230" y="30" fontSize="9" fill="#666">good light</text>
          </svg>
          <ul className="text-sm text-muted-foreground space-y-2 list-disc pl-5">
            <li>Lay your hand flat, fingers slightly apart, on a table next to a standard bank card.</li>
            <li>Hold your phone directly above (not at an angle) so the whole hand and card are in frame.</li>
            <li>Use bright, even light and avoid shadows across your nails.</li>
            <li>Your photo stays on this device. Nothing is uploaded.</li>
          </ul>
          <button type="button" className={btnPrimary} onClick={() => setStep("photo")}>
            <Camera className="w-4 h-4" /> Continue
          </button>
        </div>
      )}

      {step === "photo" && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Take a photo or choose one from your gallery.</p>
          <label className={`${btnPrimary} cursor-pointer`}>
            <Camera className="w-4 h-4" /> Take or upload photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
      )}

      {interactive && img && (
        <div className="space-y-4">
          <div>
            <p className="font-display text-lg text-foreground">
              {step === "corners"
                ? corners.length < 4
                  ? `Tap corner ${corners.length + 1} of 4 of your bank card`
                  : "Card outlined. Check it fits the card edges."
                : `Tap the ${side} edge of your ${finger} nail`}
            </p>
            <p className="text-sm text-muted-foreground">
              {step === "corners"
                ? "Touch and hold to see a magnifier, slide to the exact corner, then lift. Any order works."
                : `Finger ${fingerIdx + 1} of 5. Tap the widest point of the nail, either side of it.`}
            </p>
          </div>

          <div ref={boxRef} className="relative w-full select-none">
            <canvas
              ref={canvasRef}
              style={{ width: boxW, height: boxH, touchAction: "none" }}
              className="block rounded-xl cursor-crosshair"
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={() => setCursor(null)}
            />
            {cursor && (
              <canvas
                ref={loupeRef}
                style={loupeStyle}
                className="absolute pointer-events-none rounded-full border-2 border-white shadow-lg"
              />
            )}
          </div>

          {quad && !quad.ok && (
            <p className="text-sm text-destructive flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {quad.problems.join(" ")}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="button" className={btnGhost} onClick={undo} disabled={step === "corners" && corners.length === 0}>
              <Undo2 className="w-4 h-4" /> Undo
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => (step === "corners" ? setCorners([]) : setNailPts([]))}
            >
              <RotateCcw className="w-4 h-4" /> Reset
            </button>
            <button type="button" className={btnGhost} onClick={retake}>
              New photo
            </button>
            {step === "corners" && (
              <button type="button" className={btnPrimary} disabled={!H} onClick={() => setStep("nails")}>
                Continue
              </button>
            )}
          </div>
        </div>
      )}

      {step === "results" && results && (
        <div className="space-y-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 font-medium">Finger</th>
                <th className="py-2 font-medium">Width</th>
                <th className="py-2 font-medium">Size</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {FINGERS.map((f) => {
                const r = results.r[f];
                return (
                  <tr key={f} className="border-t border-border">
                    <td className="py-2 text-foreground">{f}</td>
                    <td className="py-2">{results.w[f].toFixed(1)} mm</td>
                    <td className="py-2 font-semibold text-primary">{r.size}</td>
                    <td className="py-2">
                      {r.outOfRange && <span className="text-xs text-destructive">Out of range, check by hand</span>}
                      {!r.outOfRange && r.borderline && r.spare && (
                        <span className="text-xs rounded-full bg-primary/10 text-primary px-2 py-0.5">
                          Borderline: spare size {r.spare}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">
            Sizes include a small allowance for nail curvature. Borderline fingers get an adjacent spare size.
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={btnGhost} onClick={retake}>
              <RotateCcw className="w-4 h-4" /> Retake
            </button>
            <button type="button" className={btnPrimary} onClick={finish}>
              <Check className="w-4 h-4" /> Use these sizes
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default PhotoSizer;
