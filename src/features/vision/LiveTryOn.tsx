import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Copy,
  Download,
  ExternalLink,
  Hand,
  ImageIcon,
  Loader2,
  ShieldCheck,
  SwitchCamera,
} from "lucide-react";
import { toast } from "sonner";
import type { NailArt, NailFinish, NailLength, NailShape } from "@/types/nails";
import {
  classifyCameraError,
  getCameraSupport,
  getOpenInBrowserHelp,
  isMobileUA,
  type CameraErrorKind,
  type CameraSupport,
} from "./cameraSupport";
import { getHandLandmarker, HandLandmarkerLoadError, toDetectedHands, type HandLandmarker } from "./handLandmarker";
import { HandSmoother, type SmoothedHand } from "./handSmoother";
import { computeNailPlacements } from "./nailGeometry";
import { drawNails, preloadArt, type ArtFit } from "./renderer2d";

export interface LiveTryOnProps {
  art: NailArt | null;
  shape: NailShape;
  length: NailLength;
  finish: NailFinish;
  onSnapshot?: (dataUrl: string) => void;
  /** Called when the user asks to switch to photo mode (camera unavailable etc.). */
  onFallback?: () => void;
  /** See PhotoTryOn: "center-crop" (default without perFinger) or "full". */
  artFit?: ArtFit;
}

type Status = "idle" | "starting" | "running" | "failed";
type Facing = "user" | "environment";
type Guide = "no-hand" | "palm" | null;
type FailReason = CameraSupport["reason"] | CameraErrorKind | "model";

const DETECT_INTERVAL_MS = 1000 / 18;

const FAIL_COPY: Record<NonNullable<FailReason>, { title: string; body: string }> = {
  "in-app-browser": {
    title: "Open in your browser for live try-on",
    body: "In-app browsers (Instagram, TikTok, Facebook and others) block the camera. Open this page in Safari or Chrome, or try a photo instead.",
  },
  "insecure-context": {
    title: "Camera needs a secure connection",
    body: "Live try-on only works over https. Try a photo instead.",
  },
  "no-getusermedia": {
    title: "Camera not supported here",
    body: "This browser can't share the camera. Use a recent Safari or Chrome, or try a photo instead.",
  },
  denied: {
    title: "Camera permission was blocked",
    body: "Allow camera access in your browser's site settings and try again, or use a photo instead.",
  },
  "not-found": {
    title: "No camera found",
    body: "We couldn't find a camera on this device. Try a photo instead.",
  },
  "in-use": {
    title: "Camera is busy",
    body: "Another app may be using the camera. Close it and try again, or use a photo instead.",
  },
  insecure: {
    title: "Camera blocked by the browser",
    body: "Your browser blocked camera access for this page. Try a photo instead.",
  },
  unknown: {
    title: "Couldn't start the camera",
    body: "Something went wrong starting the camera. Try again, or use a photo instead.",
  },
  model: {
    title: "Couldn't start hand tracking",
    body: "The hand-tracking engine didn't load. Check your connection and try again, or use a photo instead.",
  },
};

const LiveTryOn = ({ art, shape, length, finish, onSnapshot, onFallback, artFit }: LiveTryOnProps) => {
  const support = useMemo(() => getCameraSupport(), []);
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const mobile = isMobileUA(ua);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const handsRef = useRef<SmoothedHand[]>([]);
  const smootherRef = useRef(new HandSmoother());
  const mirrorRef = useRef(false);
  const startToken = useRef(0);
  const propsRef = useRef({ art, shape, length, finish, artFit });
  useEffect(() => {
    propsRef.current = { art, shape, length, finish, artFit };
  }, [art, shape, length, finish, artFit]);

  const [status, setStatus] = useState<Status>("idle");
  const [failReason, setFailReason] = useState<FailReason>(support.reason);
  const [facing, setFacing] = useState<Facing>(mobile ? "environment" : "user");
  const [guide, setGuide] = useState<Guide>(null);
  const [fps, setFps] = useState<{ draw: number; detect: number } | null>(null);

  useEffect(() => {
    preloadArt(art).catch(() => undefined);
  }, [art]);

  const stop = useCallback(() => {
    startToken.current++;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
    }
    handsRef.current = [];
    smootherRef.current.reset();
  }, []);

  const loop = useCallback(() => {
    let lastDetect = 0;
    let lastTs = 0;
    let frames = 0;
    let detections = 0;
    let fpsWindowStart = performance.now();

    const tick = (now: number) => {
      rafRef.current = requestAnimationFrame(tick);
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      const landmarker = landmarkerRef.current;
      if (landmarker && now - lastDetect >= DETECT_INTERVAL_MS) {
        lastDetect = now;
        const ts = Math.max(now, lastTs + 1); // must strictly increase
        lastTs = ts;
        try {
          const detected = toDetectedHands(landmarker.detectForVideo(video, ts));
          const size = { width: vw, height: vh };
          const { length: len, shape: sh } = propsRef.current;
          const geo = detected.map((h) =>
            computeNailPlacements(h.landmarks, size, {
              length: len,
              shape: sh,
              handedness: h.handedness,
              handednessScore: h.score,
            }),
          );
          const wrists = detected.map((h) => ({ x: h.landmarks[0].x * vw, y: h.landmarks[0].y * vh }));
          handsRef.current = smootherRef.current.update(geo, wrists, ts / 1000);
          detections++;
          const nextGuide: Guide =
            handsRef.current.length === 0 ? "no-hand" : handsRef.current.some((h) => h.backOfHand) ? null : "palm";
          setGuide(nextGuide);
        } catch {
          // A single failed frame shouldn't kill the loop.
        }
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      if (mirrorRef.current) {
        ctx.translate(vw, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, vw, vh);
      const { art: a, shape: sh, finish: fi, artFit: fit } = propsRef.current;
      for (const hand of handsRef.current) {
        if (!hand.backOfHand) continue;
        drawNails(ctx, hand.nails, { art: a, shape: sh, finish: fi, tilt: hand.tilt, time: now / 1000, artFit: fit });
      }
      ctx.restore();

      if (import.meta.env.DEV) {
        frames++;
        const elapsed = now - fpsWindowStart;
        if (elapsed >= 1000) {
          setFps({ draw: Math.round((frames * 1000) / elapsed), detect: Math.round((detections * 1000) / elapsed) });
          frames = 0;
          detections = 0;
          fpsWindowStart = now;
        }
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const start = useCallback(
    async (wantFacing: Facing) => {
      stop();
      const token = ++startToken.current;
      setStatus("starting");
      setGuide(null);
      const modelPromise = getHandLandmarker("VIDEO");
      modelPromise.catch(() => undefined);
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: wantFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (err) {
        if (token !== startToken.current) return;
        setFailReason(classifyCameraError(err));
        setStatus("failed");
        return;
      }
      if (token !== startToken.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const settings = stream.getVideoTracks()[0]?.getSettings?.() ?? {};
      mirrorRef.current = settings.facingMode ? settings.facingMode === "user" : wantFacing === "user" || !mobile;

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // Autoplay quirks: muted + playsInline normally avoids this; drawing waits for readyState.
      }
      try {
        landmarkerRef.current = await modelPromise;
      } catch (err) {
        if (token !== startToken.current) return;
        stop();
        setFailReason("model");
        setStatus("failed");
        if (!(err instanceof HandLandmarkerLoadError)) console.error(err);
        return;
      }
      if (token !== startToken.current) return;
      setStatus("running");
      loop();
    },
    [loop, mobile, stop],
  );

  // Stop everything on unmount.
  useEffect(() => stop, [stop]);

  // Stop the camera while the tab is hidden; resume when visible again.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && streamRef.current) {
        stop();
        setStatus("idle");
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [stop]);

  const toggleCamera = () => {
    const next: Facing = facing === "user" ? "environment" : "user";
    setFacing(next);
    if (status === "running" || status === "starting") void start(next);
  };

  const snapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas || status !== "running") return;
    try {
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      onSnapshot?.(dataUrl);
      toast.success("Snapshot saved");
    } catch {
      toast.error("Couldn't save this snapshot (the design image blocks export).");
    }
  };

  /* ------------------------------ fallback card ------------------------------ */
  const showFallback = !support.canUseCamera || status === "failed";
  if (showFallback) {
    const reason = (support.canUseCamera ? failReason : support.reason) ?? "unknown";
    const copy = FAIL_COPY[reason];
    const pageUrl = typeof window !== "undefined" ? window.location.href : "";
    const help = reason === "in-app-browser" ? getOpenInBrowserHelp(pageUrl, ua) : null;
    const copyLink = async () => {
      try {
        await navigator.clipboard.writeText(pageUrl);
        toast.success("Link copied – paste it into Safari or Chrome");
      } catch {
        toast.error("Couldn't copy the link");
      }
    };
    return (
      <div className="glass-card rounded-3xl p-6 md:p-8 w-full text-center" role="alert">
        <span className="mx-auto mb-4 w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center">
          <CameraOff className="w-6 h-6 text-primary" />
        </span>
        <h3 className="font-display text-xl font-bold text-foreground mb-2">{copy.title}</h3>
        <p className="font-body text-sm text-muted-foreground max-w-md mx-auto">{copy.body}</p>
        {help && <p className="font-body text-sm text-foreground mt-3 max-w-md mx-auto">{help.instructions}</p>}

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {onFallback && (
            <button
              type="button"
              onClick={onFallback}
              className="inline-flex items-center gap-2 rounded-2xl gradient-coral px-5 py-3 font-body font-semibold text-white shadow-md transition hover:opacity-90"
            >
              <ImageIcon className="w-4 h-4" />
              Use a photo instead
            </button>
          )}
          {help?.url && (
            <a
              href={help.url}
              className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background/70 px-5 py-3 font-body font-semibold text-foreground transition hover:bg-background"
            >
              <ExternalLink className="w-4 h-4" />
              {help.platform === "android" ? "Open in Chrome" : "Open in Safari"}
            </a>
          )}
          {help && (
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background/70 px-5 py-3 font-body font-semibold text-foreground transition hover:bg-background"
            >
              <Copy className="w-4 h-4" />
              Copy link
            </button>
          )}
          {support.canUseCamera && reason !== "not-found" && (
            <button
              type="button"
              onClick={() => void start(facing)}
              className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background/70 px-5 py-3 font-body font-semibold text-foreground transition hover:bg-background"
            >
              <Camera className="w-4 h-4" />
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  /* --------------------------------- camera --------------------------------- */
  return (
    <div className="glass-card rounded-3xl p-5 md:p-6 w-full">
      <div className="relative w-full rounded-2xl overflow-hidden bg-foreground/90 aspect-[3/4] md:aspect-video">
        {/* The video is only a frame source; the canvas shows video + nails in sync. */}
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full opacity-0 pointer-events-none"
          playsInline
          muted
          autoPlay
        />
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover" aria-label="Live nail try-on" />

        {status === "idle" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center bg-background/80">
            <span className="w-16 h-16 rounded-full gradient-coral flex items-center justify-center shadow-lg">
              <Camera className="w-7 h-7 text-white" />
            </span>
            <p className="font-display text-xl font-bold text-foreground">Live try-on</p>
            <p className="font-body text-sm text-muted-foreground max-w-xs">
              Show the back of your hand to the camera with fingers spread.
            </p>
            <button
              type="button"
              onClick={() => void start(facing)}
              className="inline-flex items-center gap-2 rounded-2xl gradient-coral px-6 py-3 font-body font-semibold text-white shadow-md transition hover:opacity-90"
            >
              <Camera className="w-4 h-4" />
              Start camera
            </button>
          </div>
        )}

        {status === "starting" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 backdrop-blur-sm">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="font-body text-sm text-foreground">Starting camera & hand tracking…</p>
          </div>
        )}

        {status === "running" && guide && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-2xl bg-background/85 px-4 py-3 backdrop-blur-sm">
            <Hand className="w-5 h-5 text-primary flex-shrink-0" />
            <p className="font-body text-sm text-foreground text-left">
              {guide === "no-hand"
                ? "Hold your hand up – back of hand to the camera, fingers spread."
                : "That's your palm – turn your hand so the back faces the camera."}
            </p>
          </div>
        )}

        {import.meta.env.DEV && status === "running" && fps && (
          <div className="absolute top-2 left-2 rounded-md bg-black/60 px-2 py-1 font-mono text-[10px] text-white">
            {fps.draw} fps · {fps.detect} det/s
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={toggleCamera}
          disabled={status === "starting"}
          className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 rounded-2xl border border-border bg-background/70 px-5 py-3 font-body font-semibold text-foreground transition hover:bg-background disabled:opacity-50"
        >
          <SwitchCamera className="w-4 h-4" />
          {facing === "user" ? "Use rear camera" : "Use front camera"}
        </button>
        <button
          type="button"
          onClick={snapshot}
          disabled={status !== "running"}
          className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 rounded-2xl gradient-coral px-5 py-3 font-body font-semibold text-white shadow-md transition hover:opacity-90 disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          Save snapshot
        </button>
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-xs font-body text-muted-foreground">
        <ShieldCheck className="w-3.5 h-3.5" />
        Camera frames are processed on your device and never uploaded.
      </p>
    </div>
  );
};

export default LiveTryOn;
