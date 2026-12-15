import { useCallback, useEffect, useRef, useState } from "react";
import PageShell from "@/components/layout/PageShell";
import { getHandLandmarker, toDetectedHands, type HandLandmarker } from "@/features/vision/handLandmarker";
import { computeNailPlacements } from "@/features/vision/nailGeometry";
import { imageToRgbMat, segmentNail, type NailRegion } from "@/features/nailpaint/segment";
import { loadOpenCV, type CV } from "@/features/nailpaint/opencv";
import { summarizeFrameDurations } from "@/features/nailpaint/perfStats";

type Status = "idle" | "loading" | "running" | "paused";
type FrameStats = { nails: number; grabcut: number; fallback: number; ms: number; fps: number; p95: number; width: number };
const MIN_INTERVAL_MS = 250;
type LabSettings = { maxWidth: number; iterations: number; widthScale: number; lengthScale: number };
const DEFAULT_SETTINGS: LabSettings = { maxWidth: 640, iterations: 5, widthScale: 1, lengthScale: 1 };

/** Experimental mask-only camera path. Keep it separate from customer try-on. */
export default function NailMaskLab() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const lastRegionsRef = useRef<{ hand: number; finger: string; region: NailRegion }[]>([]);
  const lastSettingsRef = useRef<LabSettings>(DEFAULT_SETTINGS);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const pausedRef = useRef(false);
  const sessionRef = useRef(0);
  const frameTimesRef = useRef<number[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<FrameStats | null>(null);
  const [showFill, setShowFill] = useState(true);
  const [settings, setSettings] = useState<LabSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const showFillRef = useRef(showFill);
  useEffect(() => { showFillRef.current = showFill; }, [showFill]);

  const stop = useCallback(() => {
    sessionRef.current++;
    activeRef.current = false;
    pausedRef.current = false;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus("idle");
  }, []);

  useEffect(() => stop, [stop]);
  useEffect(() => {
    const onVisibility = () => { if (document.hidden && activeRef.current) stop(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [stop]);

  const start = async () => {
    const session = ++sessionRef.current;
    setError("");
    setStatus("loading");
    frameTimesRef.current = [];
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot open the camera. Use HTTPS or localhost.");
      const [{ cv }, landmarker] = await Promise.all([loadOpenCV(), getHandLandmarker("VIDEO")]);
      if (session !== sessionRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
      if (session !== sessionRef.current || !videoRef.current || !canvasRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      activeRef.current = true;
      pausedRef.current = false;
      setStatus("running");
      run(cv, landmarker);
    } catch (cause) {
      if (session !== sessionRef.current) return;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setError(cause instanceof Error ? cause.message : "Could not start the mask experiment.");
      setStatus("idle");
    }
  };

  const run = (cv: CV, landmarker: HandLandmarker) => {
    let lastProcessed = 0;
    let lastTimestamp = 0;
    let completed = 0;
    const began = performance.now();
    const tick = (now: number) => {
      if (!activeRef.current) return;
      rafRef.current = requestAnimationFrame(tick);
      if (pausedRef.current) return;
      if (now - lastProcessed < MIN_INTERVAL_MS) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
      lastProcessed = now;
      const t0 = performance.now();
      const setting = settingsRef.current;
      const scale = Math.min(1, setting.maxWidth / video.videoWidth);
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      const source = sourceRef.current ?? document.createElement("canvas");
      sourceRef.current = source;
      source.width = width;
      source.height = height;
      const srcCtx = source.getContext("2d", { willReadFrequently: true });
      const outCtx = canvas.getContext("2d");
      if (!srcCtx || !outCtx) return;
      srcCtx.drawImage(video, 0, 0, width, height);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      outCtx.drawImage(source, 0, 0);
      let mat: CV | null = null;
      let nails = 0;
      let grabcut = 0;
      let fallback = 0;
      let minWidth = Infinity;
      const currentRegions: { hand: number; finger: string; region: NailRegion }[] = [];
      try {
        const timestamp = Math.max(now, lastTimestamp + 1);
        lastTimestamp = timestamp;
        const hands = toDetectedHands(landmarker.detectForVideo(source, timestamp));
        const placements = hands.map((hand) => computeNailPlacements(hand.landmarks, { width, height }, {
          length: "short", handedness: hand.handedness, handednessScore: hand.score,
        })).filter((hand) => hand.backOfHand);
        if (placements.length) mat = imageToRgbMat(cv, srcCtx.getImageData(0, 0, width, height));
        for (const [handIndex, hand] of placements.entries()) for (const nail of hand.nails) {
          const dir = { x: Math.cos(nail.angle), y: Math.sin(nail.angle) };
          const cuticle = { x: nail.cuticle.x - dir.x * nail.baseLength * 0.05, y: nail.cuticle.y - dir.y * nail.baseLength * 0.05 };
          const tip = { x: nail.cuticle.x + dir.x * nail.baseLength * 1.3 * setting.lengthScale, y: nail.cuticle.y + dir.y * nail.baseLength * 1.3 * setting.lengthScale };
          const region = segmentNail(cv, mat, { cuticle, tip, width: nail.width * setting.widthScale }, setting.iterations);
          currentRegions.push({ hand: handIndex, finger: nail.finger, region });
          drawMask(outCtx, region, showFillRef.current);
          outCtx.fillStyle = region.method === "grabcut" ? "#16a34a" : "#f59e0b";
          outCtx.font = "bold 13px sans-serif";
          outCtx.fillText(nail.finger, nail.cuticle.x + 5, nail.cuticle.y - 5);
          nails++;
          minWidth = Math.min(minWidth, nail.width);
          if (region.method === "grabcut") grabcut++;
          else fallback++;
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Frame processing failed.");
      } finally {
        mat?.delete();
      }
      lastRegionsRef.current = currentRegions;
      lastSettingsRef.current = setting;
      const ms = performance.now() - t0;
      frameTimesRef.current.push(ms);
      if (frameTimesRef.current.length > 120) frameTimesRef.current.shift();
      const summary = summarizeFrameDurations(frameTimesRef.current);
      completed++;
      setStats({ nails, grabcut, fallback, ms, fps: completed / ((performance.now() - began) / 1000), p95: summary.p95, width: Number.isFinite(minWidth) ? minWidth : 0 });
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const download = () => {
    const canvas = canvasRef.current;
    if (!canvas?.width) return;
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `nail-mask-baseline-${Date.now()}.png`;
    link.click();
  };

  const downloadSample = () => {
    const source = sourceRef.current;
    if (!source?.width) return;
    const sample = {
      version: 1,
      capturedAt: new Date().toISOString(),
      width: source.width,
      height: source.height,
      image: source.toDataURL("image/png"),
      masks: lastRegionsRef.current.map(({ hand, finger, region }) => ({
        hand, finger, method: region.method,
        x0: region.mask.x0, y0: region.mask.y0, width: region.mask.w, height: region.mask.h,
        runs: encodeMaskRuns(region.mask.data),
      })),
      stats,
      settings: lastSettingsRef.current,
    };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(sample)], { type: "application/json" }));
    link.download = `nail-mask-sample-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  return (
    <PageShell eyebrow="AR research · milestone 1" title="Live nail mask baseline"
      intro="See where the current hand-landmark and GrabCut pipeline thinks your nail plates are. Green means GrabCut returned a mask; amber means it fell back to an estimated ellipse. Colour is a method label, not proof of accuracy. Camera frames stay on this device."
      width="wide">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="rounded-2xl bg-neutral-950 overflow-hidden">
          <video ref={videoRef} playsInline muted className="hidden" />
          <canvas ref={canvasRef} className="block w-full h-auto min-h-[260px] object-contain" aria-label="Processed camera frames with nail masks" />
        </div>
        <div className="space-y-5 font-body">
          <p className="text-sm text-muted-foreground">Use the rear camera in good light. Show the back of one hand, keep fingers separated, and move slowly. This baseline processes reduced frames and may look choppy.</p>
          <div className="flex flex-wrap gap-2">
            {status === "idle" && <button type="button" onClick={() => void start()} className="rounded-xl bg-primary px-4 py-2 text-primary-foreground">Start camera</button>}
            {status === "loading" && <span className="text-sm">Loading camera and vision engines…</span>}
            {status === "running" && <button type="button" onClick={() => { pausedRef.current = true; setStatus("paused"); }} className="rounded-xl border px-4 py-2">Freeze frame</button>}
            {status === "paused" && <button type="button" onClick={() => { pausedRef.current = false; setStatus("running"); }} className="rounded-xl border px-4 py-2">Resume</button>}
            {status !== "idle" && status !== "loading" && <button type="button" onClick={stop} className="rounded-xl border px-4 py-2">Stop</button>}
            {stats && <button type="button" onClick={download} className="rounded-xl border px-4 py-2">Save frame</button>}
            {stats && <button type="button" onClick={downloadSample} className="rounded-xl border px-4 py-2">Export sample</button>}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showFill} onChange={(e) => setShowFill(e.target.checked)} /> Fill masks</label>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <label>Frame width
              <select className="mt-1 block w-full rounded-lg border bg-background p-2" value={settings.maxWidth} onChange={(e) => setSettings({ ...settings, maxWidth: Number(e.target.value) })}>
                <option value={640}>640 px</option><option value={960}>960 px</option><option value={1280}>1280 px</option>
              </select>
            </label>
            <label>GrabCut passes
              <select className="mt-1 block w-full rounded-lg border bg-background p-2" value={settings.iterations} onChange={(e) => setSettings({ ...settings, iterations: Number(e.target.value) })}>
                <option value={1}>1</option><option value={3}>3</option><option value={5}>5</option>
              </select>
            </label>
            <label>Width prior ({settings.widthScale.toFixed(2)}×)
              <input className="mt-1 w-full" type="range" min="0.6" max="1.2" step="0.05" value={settings.widthScale} onChange={(e) => setSettings({ ...settings, widthScale: Number(e.target.value) })} />
            </label>
            <label>Length prior ({settings.lengthScale.toFixed(2)}×)
              <input className="mt-1 w-full" type="range" min="0.7" max="1.3" step="0.05" value={settings.lengthScale} onChange={(e) => setSettings({ ...settings, lengthScale: Number(e.target.value) })} />
            </label>
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {stats && <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt>Nails</dt><dd>{stats.nails}</dd>
            <dt>GrabCut / fallback</dt><dd>{stats.grabcut} / {stats.fallback}</dd>
            <dt>Last frame</dt><dd>{stats.ms.toFixed(0)} ms</dd>
            <dt>Processing p95</dt><dd>{stats.p95.toFixed(0)} ms</dd>
            <dt>Effective updates</dt><dd>{stats.fps.toFixed(1)} /s</dd>
            <dt>Smallest nail width</dt><dd>{stats.width.toFixed(0)} px</dd>
          </dl>}
          <p className="text-xs text-muted-foreground">For accuracy research, export several samples with the hand facing the camera, turned diagonally, then nearly edge-on. Include a frame where the thumb nail is barely visible. Open the exported JSON in the <a className="underline" href="/lab/nail-annotator.html">local nail annotator</a> to trace only visible nail pixels or mark a nail as hidden. The first mask may take longer because models are warming up.</p>
        </div>
      </div>
    </PageShell>
  );
}

/** Flat [start, length] pairs for foreground runs in the mask's row-major byte array. */
function encodeMaskRuns(data: Uint8Array): number[] {
  const runs: number[] = [];
  for (let i = 0; i < data.length;) {
    if (!data[i]) { i++; continue; }
    const start = i;
    while (i < data.length && data[i]) i++;
    runs.push(start, i - start);
  }
  return runs;
}

function drawMask(ctx: CanvasRenderingContext2D, region: NailRegion, fill: boolean) {
  const { x0, y0, w, h, data } = region.mask;
  const overlay = ctx.createImageData(w, h);
  const colour = region.method === "grabcut" ? [22, 163, 74] : [245, 158, 11];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!data[i]) continue;
    const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !data[i - 1] || !data[i + 1] || !data[i - w] || !data[i + w];
    if (!fill && !edge) continue;
    const j = i * 4;
    overlay.data[j] = colour[0];
    overlay.data[j + 1] = colour[1];
    overlay.data[j + 2] = colour[2];
    overlay.data[j + 3] = edge ? 255 : 115;
  }
  const layer = document.createElement("canvas");
  layer.width = w;
  layer.height = h;
  layer.getContext("2d")?.putImageData(overlay, 0, 0);
  ctx.drawImage(layer, x0, y0);
}
