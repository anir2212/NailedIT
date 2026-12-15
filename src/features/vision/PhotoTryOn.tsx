import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, Download, Hand, Loader2, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { toast } from "sonner";
import type { NailArt, NailFinish, NailLength, NailShape } from "@/types/nails";
import { getHandLandmarker, HandLandmarkerLoadError, toDetectedHands, type DetectedHand } from "./handLandmarker";
import { computeNailPlacements } from "./nailGeometry";
import { drawNails, preloadArt, type ArtFit } from "./renderer2d";

export interface TryOnProps {
  art: NailArt | null;
  shape: NailShape;
  length: NailLength;
  finish: NailFinish;
  onSnapshot?: (dataUrl: string) => void;
  /**
   * How the shared `art.image` maps onto each nail: "center-crop" samples the middle
   * of a whole-hand catalog photo, "full" uses the whole image. Defaults to
   * "center-crop" when `art.perFinger` is absent, "full" otherwise. Per-finger
   * images always use "full".
   */
  artFit?: ArtFit;
}

type Status = "idle" | "loading" | "ready" | "no-hand" | "palm" | "error";

const MAX_SIDE = 1280;

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode"));
      img.src = url;
    });
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) throw new Error("decode");
    const scale = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const c = document.createElement("canvas");
    c.width = Math.round(iw * scale);
    c.height = Math.round(ih * scale);
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const PhotoTryOn = ({ art, shape, length, finish, onSnapshot, artFit }: TryOnProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [hands, setHands] = useState<DetectedHand[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [artVersion, setArtVersion] = useState(0);
  const runId = useRef(0);

  // Load artwork; re-render once images arrive.
  useEffect(() => {
    let alive = true;
    preloadArt(art).then(() => alive && setArtVersion((v) => v + 1));
    return () => {
      alive = false;
    };
  }, [art]);

  // Warm up the model in the background so the first detection is faster.
  useEffect(() => {
    const id = window.setTimeout(() => {
      getHandLandmarker("IMAGE").catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(id);
  }, []);

  const handleFile = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    const id = ++runId.current;
    setStatus("loading");
    setErrorMsg("");
    setHands([]);
    try {
      const canvas = await fileToCanvas(file);
      if (id !== runId.current) return;
      setPhoto(canvas);
      const landmarker = await getHandLandmarker("IMAGE");
      if (id !== runId.current) return;
      const detected = toDetectedHands(landmarker.detect(canvas));
      setHands(detected);
      if (detected.length === 0) {
        setStatus("no-hand");
        return;
      }
      const size = { width: canvas.width, height: canvas.height };
      const anyBack = detected.some(
        (h) => computeNailPlacements(h.landmarks, size, { length: "short", handedness: h.handedness, handednessScore: h.score }).backOfHand,
      );
      setStatus(anyBack ? "ready" : "palm");
    } catch (err) {
      if (id !== runId.current) return;
      setStatus("error");
      setErrorMsg(
        err instanceof HandLandmarkerLoadError
          ? err.message
          : "We couldn't read that photo. Try another image (JPEG or PNG).",
      );
    }
  }, []);

  // Draw photo + nails. Prop changes re-render without re-detecting.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !photo) return;
    canvas.width = photo.width;
    canvas.height = photo.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(photo, 0, 0);
    const size = { width: photo.width, height: photo.height };
    for (const h of hands) {
      const geo = computeNailPlacements(h.landmarks, size, {
        length,
        shape,
        handedness: h.handedness,
        handednessScore: h.score,
      });
      if (!geo.backOfHand) continue;
      drawNails(ctx, geo.nails, { art, shape, finish, tilt: geo.tilt, artFit });
    }
  }, [photo, hands, art, shape, length, finish, artFit, artVersion]);

  const snapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas || !photo) return;
    try {
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      onSnapshot?.(dataUrl);
      toast.success("Snapshot saved");
    } catch {
      toast.error("Couldn't save this snapshot (the design image blocks export).");
    }
  };

  const pick = () => inputRef.current?.click();
  const busy = status === "loading";

  return (
    <div className="glass-card rounded-3xl p-5 md:p-6 w-full">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFile}
        aria-label="Upload a photo of your hand"
      />

      <div className="relative w-full rounded-2xl overflow-hidden bg-muted/60 min-h-[260px] flex items-center justify-center">
        {photo ? (
          <canvas ref={canvasRef} className="block w-full h-auto" aria-label="Your hand with the selected nails" />
        ) : (
          <button
            type="button"
            onClick={pick}
            className="flex flex-col items-center gap-3 p-10 text-center"
          >
            <span className="w-16 h-16 rounded-full gradient-coral flex items-center justify-center shadow-lg">
              <Camera className="w-7 h-7 text-white" />
            </span>
            <span className="font-display text-xl font-bold text-foreground">Try them on your hand</span>
            <span className="font-body text-sm text-muted-foreground max-w-xs">
              Lay your hand flat, back of the hand to the camera, fingers spread.
            </span>
          </button>
        )}

        {busy && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 backdrop-blur-sm">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="font-body text-sm text-foreground">Finding your nails…</p>
          </div>
        )}
      </div>

      {(status === "no-hand" || status === "palm" || status === "error") && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl bg-primary/10 p-4" role="alert">
          <Hand className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
          <p className="font-body text-sm text-foreground">
            {status === "no-hand" && "No hand found – lay your hand flat, back of hand to camera, fingers spread."}
            {status === "palm" && "We can see your palm – flip your hand so the back of it faces the camera."}
            {status === "error" && errorMsg}
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={pick}
          disabled={busy}
          className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 rounded-2xl border border-border bg-background/70 px-5 py-3 font-body font-semibold text-foreground transition hover:bg-background disabled:opacity-50"
        >
          {photo ? <RefreshCw className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
          {photo ? "New photo" : "Upload / take photo"}
        </button>
        {photo && (
          <button
            type="button"
            onClick={snapshot}
            disabled={busy}
            className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 rounded-2xl gradient-coral px-5 py-3 font-body font-semibold text-white shadow-md transition hover:opacity-90 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Save snapshot
          </button>
        )}
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-xs font-body text-muted-foreground">
        <ShieldCheck className="w-3.5 h-3.5" />
        Your photo is processed on your device and never uploaded.
      </p>
    </div>
  );
};

export default PhotoTryOn;
