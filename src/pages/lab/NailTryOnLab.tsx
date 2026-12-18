import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { classifyCameraError } from "@/features/vision/cameraSupport";
import { toast } from "sonner";
import { useSearchParams } from "react-router-dom";
import PageShell from "@/components/layout/PageShell";
import { shapes } from "@/data/nailOptions";
import { assignDesigns, designNails, findNails, toWorkingCanvas, turnDesign, type NailPhoto } from "@/features/nailpaint/findNails";
import type { ReaderOptions } from "@/features/nailpaint/designReader";
import { readFocus, readLook, readSkin, readWhite } from "@/features/nailpaint/handPhoto";
import { GUIDE, measurePixels } from "@/features/nailpaint/pixelData";
import { toPhoto } from "@/features/nailpaint/nailSurface";
import { readForm, unrollDesign, wearDesign, WHITE_PAINT, type DesignTexture, type WearMode } from "@/features/nailpaint/nailTryOn";
import { fileToDataUrl, loadImage } from "@/lib/image";
import { saveFile, zip } from "@/lib/zip";
import type { Finger, NailLength, NailShape } from "@/types/nails";

// Lab: wear any photographed nail design on a photo of your own hand. Needs the
// nail model server, so it is not linked from the shop.

/** Pinterest links: the dev server answers locally; the hosted site sets this to the Modal deployment. */
const DESIGN_LINK_SERVER = ((import.meta.env.VITE_DESIGN_LINK_URL as string | undefined) ?? "").replace(/\/$/, "");

/** One texture per nail in the design photo. */
interface Design {
  nails: { finger: Finger | null; texture: DesignTexture }[];
  turn: () => Design;
}
/** `reader` picks the experimental design reader (?reader=v2); off by default. */
const photoDesign = (photo: NailPhoto, reader: ReaderOptions = {}): Design => {
  const fits = photo.nails.map((n) => n.fit);
  const form = readForm(fits);
  const white = WHITE_PAINT * readWhite(photo.image, fits);
  const skin = readSkin(photo.image, fits);
  return {
    nails: photo.nails.map((n) => ({ finger: n.finger, texture: { ...unrollDesign(photo.image, n.fit, reader), form, white, skin, focus: readFocus(photo.image, n.fit).blur / (n.fit.right - n.fit.left) } })),
    turn: () => photoDesign(turnDesign(photo), reader),
  };
};
/** Press-ons are out of sight while the painted look is being perfected. */
const SHOW_PRESS_ONS = false;
const LENGTHS: NailLength[] = ["short", "medium", "long"];

const readPhoto = async (src: string) => {
  const el = await loadImage(src);
  return findNails(toWorkingCanvas(el, el.naturalWidth, el.naturalHeight));
};

const toPng = (image: ImageData) =>
  new Promise<Blob>((resolve, reject) => {
    const el = document.createElement("canvas");
    el.width = image.width;
    el.height = image.height;
    el.getContext("2d")?.putImageData(image, 0, 0);
    el.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be saved."))), "image/png");
  });
/** Lets a message appear on screen before slow work blocks the page. */
const painted = () => new Promise((done) => setTimeout(done, 50));
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const stamp = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()].map((v) => String(v).padStart(2, "0")).join("");
};

const pill = (on: boolean) =>
  `px-4 py-2 rounded-full font-body text-sm border transition-colors ${on ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border hover:border-primary/60"} disabled:opacity-50 disabled:cursor-not-allowed`;
const FINDING = "Finding your nails…";

const NailTryOnLab = () => {
  // Experimental design reader, only with ?reader=v2 in the address. Off by default.
  const [params] = useSearchParams();
  const readerV2 = params.get("reader") === "v2";
  const [design, setDesign] = useState<Design | null>(null);
  const [designSrc, setDesignSrc] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [hand, setHand] = useState<NailPhoto | null>(null);
  const [mode, setMode] = useState<WearMode>("painted");
  const [shape, setShape] = useState<NailShape | "design">("design");
  const [length, setLength] = useState<NailLength>("medium");
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  // Phones and tablets use their own camera app: a web page only gets video
  // frames, which are smaller and noisier than a real photo.
  const [ownCamera] = useState(() => matchMedia("(pointer: coarse)").matches);
  const [picked, setPicked] = useState<number | null>(null);
  const [rolls, setRolls] = useState<Record<number, number>>({});
  const [swaps, setSwaps] = useState<Record<number, number>>({});
  /** Wrongly found nails the person took off, by their place in hand.nails. */
  const [removed, setRemoved] = useState<number[]>([]);
  const [showPhoto, setShowPhoto] = useState(false);
  /** The photo being read, shown under the loading message. */
  const [preview, setPreview] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  /** The last finished picture, and the hand it belongs to. */
  const [worn, setWorn] = useState<{ hand: NailPhoto; image: ImageData } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const stopCamera = () => {
    const stream = video.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (video.current) video.current.srcObject = null;
    setLive(false);
  };
  useEffect(() => {
    const el = video.current;
    return () => (el?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
  }, []);

  // The loading message sits on the photo, so bring the photo into view on small screens.
  useEffect(() => {
    if (!busy) return;
    stage.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    try {
      await work();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try another photo.");
    } finally {
      setBusy(null);
      setPreview(null);
    }
  };
  const wearPhoto = async (src: string) => {
    const found = await readPhoto(src);
    if (!found.nails.length) throw new Error("No nails found in that design photo. Use one where the nails are clearly visible.");
    setDesign(photoDesign(designNails(found), { designReaderV2: readerV2 }));
    setDesignSrc(src);
    setSwaps({});
  };
  const openFile = (file: File) =>
    fileToDataUrl(file, 4096, 0.95).catch(() => {
      throw new Error("That file could not be opened as a photo.");
    });
  const chooseDesign = (file: File) =>
    run("Reading the design…", async () => {
      const src = await openFile(file);
      if (!hand) setPreview(src);
      await wearPhoto(src);
    });
  const chooseLink = () =>
    run("Getting the design from Pinterest…", async () => {
      const reply = await fetch(`${DESIGN_LINK_SERVER}/design-link?url=${encodeURIComponent(link)}`).catch(() => null);
      if (!reply) throw new Error("Could not get that design. Check the connection and try again.");
      if (reply.status === 422 || reply.status === 502) throw new Error(await reply.text());
      const picture = await reply.blob();
      if (!reply.ok || !picture.type.startsWith("image/")) throw new Error("Pinterest links do not work here yet. Save the picture and upload it instead.");
      await wearPhoto(await fileToDataUrl(new File([picture], "design", { type: picture.type }), 4096, 0.95));
      setLink("");
    });
  const acceptHand = (found: NailPhoto) => {
    if (!found.nails.length) throw new Error("No nails found. Move closer, add light, and show the backs of your nails.");
    setHand(found);
    setRolls({});
    setSwaps({});
    setRemoved([]);
    setPicked(null);
    setShowPhoto(false);
  };
  /** Back to an empty hand. The chosen design and how it is worn stay. */
  const clearHand = () => {
    stopCamera();
    setHand(null);
    setRolls({});
    setSwaps({});
    setRemoved([]);
    setPicked(null);
    setShowPhoto(false);
  };
  /** Takes the design off. The hand photo stays. */
  const clearDesign = () => {
    setDesign(null);
    setDesignSrc(null);
    setSwaps({});
    setPicked(null);
    setShowPhoto(false);
  };
  const startCamera = () =>
    run("Starting the camera…", async () => {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("The camera only works on a secure (https) page. You can still use \"Use a hand photo\".");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        if (!video.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.current.srcObject = stream;
        setLive(true);
        await video.current.play();
      } catch (e) {
        stopCamera();
        const kind = classifyCameraError(e);
        if (kind === "denied") throw new Error("Camera access was refused. Allow it for this page in your browser's settings, then try again.");
        if (kind === "not-found") throw new Error("No camera was found on this device.");
        if (kind === "in-use") throw new Error("Another app is using the camera. Close it and try again.");
        throw e;
      }
    });
  const takePhoto = () =>
    run(FINDING, async () => {
      const el = video.current;
      if (!el) return;
      const shot = toWorkingCanvas(el, el.videoWidth, el.videoHeight);
      setPreview(shot.toDataURL("image/jpeg", 0.8));
      stopCamera();
      acceptHand(await findNails(shot));
    });

  const textures = useMemo(() => design?.nails.map((n) => n.texture) ?? [], [design]);
  /** Places in hand.nails that are really nails. */
  const kept = useMemo(() => hand?.nails.flatMap((_, i) => (removed.includes(i) ? [] : [i])) ?? [], [hand, removed]);
  /** Design for each place in hand.nails; a removed nail gets none and uses none up. */
  const assigned = useMemo(() => {
    const out: Record<number, number> = {};
    if (hand && design) assignDesigns(kept.map((i) => hand.nails[i]), design.nails).forEach((d, k) => (out[kept[k]] = d));
    return out;
  }, [hand, design, kept]);

  const looks = useMemo(() => (hand ? readLook(hand.image, hand.nails.map((n) => n.fit)) : []), [hand]);

  const wear = useCallback((on: NailPhoto) => {
    const out = new ImageData(new Uint8ClampedArray(on.image.data), on.image.width, on.image.height);
    kept.forEach((i) => {
      const nail = on.nails[i];
      const texture = textures[swaps[i] ?? assigned[i]];
      if (texture) wearDesign(on.image, out, nail.mask, { ...nail.fit, roll: rolls[i] ?? nail.fit.roll }, texture, { mode, shape, length, shading: 0.8, look: looks[i], finish: "real" });
    });
    return out;
  }, [looks, textures, kept, assigned, swaps, rolls, mode, shape, length]);

  // Drawing takes a moment and blocks the page, so the note appears first and
  // quick changes in a row (dragging the roll slider) are drawn once.
  useEffect(() => {
    if (!hand || !design) {
      setWorn(null);
      setDrawing(false);
      return;
    }
    setDrawing(true);
    const timer = setTimeout(() => {
      setWorn({ hand, image: wear(hand) });
      setDrawing(false);
    }, 60);
    return () => clearTimeout(timer);
  }, [hand, design, wear]);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !hand) return;
    ctx.canvas.width = hand.image.width;
    ctx.canvas.height = hand.image.height;
    ctx.putImageData(!showPhoto && worn?.hand === hand ? worn.image : hand.image, 0, 0);
    if (picked !== null && hand.nails[picked]) {
      const { fit } = hand.nails[picked];
      const c = toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2);
      ctx.strokeStyle = "#00c2ff";
      ctx.lineWidth = Math.max(2, hand.image.width / 600);
      ctx.beginPath();
      ctx.arc(c.x, c.y, fit.length * 0.95, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [hand, worn, picked, showPhoto]);

  const nailName = (i: number) => hand?.nails[i].finger ?? `Nail ${i + 1}`;
  const removeNail = (i: number) => {
    setRemoved([...removed, i]);
    setPicked(null);
  };
  /** Tapping a nail in the photo picks it; tapping elsewhere lets go. */
  const pickAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!hand) return;
    const box = e.currentTarget.getBoundingClientRect();
    const k = Math.min(box.width / hand.image.width, box.height / hand.image.height);
    const x = (e.clientX - box.left - (box.width - hand.image.width * k) / 2) / k;
    const y = (e.clientY - box.top - (box.height - hand.image.height * k) / 2) / k;
    const near = kept
      .map((i) => {
        const { fit } = hand.nails[i];
        const c = toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2);
        return { i, far: Math.hypot(c.x - x, c.y - y) / fit.length };
      })
      .filter((n) => n.far < 0.95)
      .sort((a, b) => a.far - b.far)[0];
    setPicked(!near || near.i === picked ? null : near.i);
  };

  const savePicture = () =>
    run("Saving the picture…", async () => {
      await painted();
      if (hand) saveFile(await toPng(showPhoto ? hand.image : wear(hand)), `nail-try-on-${stamp()}.png`);
    });
  const exportData = () =>
    run("Collecting the pixels…", async () => {
      if (!hand) return;
      await painted();
      const looked = [{ name: "realistic", image: wear(hand) }];
      const nails = kept.map((i) => ({ name: nailName(i), mask: hand.nails[i].mask, fit: { ...hand.nails[i].fit, roll: rolls[i] ?? hand.nails[i].fit.roll } }));
      const { csv, summary } = measurePixels(hand.image, nails, looked);
      const settings = {
        saved_at: new Date().toISOString(), width: hand.image.width, height: hand.image.height, worn_as: mode,
        ...(mode === "press-on" ? { shape, ...(shape === "design" ? {} : { length }) } : {}),
      };
      const light = kept.map((at, i) => ({ at: looks[at], name: nails[i].name })).map(({ at: l, name }) => ({ nail: name, photo_blur_px: l.blur, photo_noise: l.noise?.strength, photo_white: l.white, light_hardness: l.hardness, own_reflection_found: !!l.mirror }));
      const text = (value: string) => new TextEncoder().encode(value);
      saveFile(await zip([
        { name: "read-me.txt", data: text(GUIDE) },
        { name: "summary.json", data: text(JSON.stringify({ settings, nails: summary.map((n, i) => ({ ...n, light: light[i] })) }, null, 2)) },
        { name: "pixels.csv", data: await bytesOf(csv) },
        { name: "photo.png", data: await bytesOf(await toPng(hand.image)) },
        ...(await Promise.all(looked.map(async ({ name, image }) => ({ name: `${name}.png`, data: await bytesOf(await toPng(image)) })))),
      ]), `nail-data-${stamp()}.zip`);
    });

  const acceptHandPhoto = (file: File) => {
    stopCamera();
    void run(FINDING, async () => {
      const src = await openFile(file);
      setPreview(src);
      acceptHand(await readPhoto(src));
    });
  };
  const upload = (label: React.ReactNode, testId: string, onPick: (file: File) => void, { camera = false, look = pill(false) } = {}) => (
    <label className={`${look} inline-flex items-center justify-center gap-2 focus-within:ring-2 focus-within:ring-ring ${busy ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
      {label}
      <input
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        className="sr-only"
        data-testid={testId}
        disabled={busy !== null}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );

  const card = "rounded-2xl border border-border bg-card p-4 sm:p-5";
  const heading = "font-display text-lg font-bold mb-3";
  const field = "block w-full mt-1 rounded-lg border border-border bg-background px-3 py-2 text-base";
  const photo = "w-full max-h-[72vh] object-contain";
  // The first time a design goes on there is nothing else to look at yet.
  const loading = busy ?? (drawing && worn?.hand !== hand ? "Putting the design on…" : null);
  const status = loading
    ?? (hand && design ? `${kept.length} ${kept.length === 1 ? "nail" : "nails"}. Tap one to adjust or remove it.`
      : hand ? "Now add a design."
      : design ? "Now add a photo of your hand."
      : "Add a photo of your hand and a design to start.");

  return (
    <PageShell eyebrow="Prototype" title="Wear a design" intro="Add a photo of your hand and any nail design, and see it on your nails. Unlike our shop try-on, this prototype sends your photos to our nail finder server, hosted by Modal." width="wide">
      {readerV2 && (
        <p role="status" className="mb-4 rounded-xl border border-amber-400 bg-amber-50 px-4 py-2 font-body text-sm text-amber-900">
          Experimental design reader (v2) is on for designs added from now. Remove <code>?reader=v2</code> from the address to go back to the standard reader.
        </p>
      )}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <section className="lg:sticky lg:top-24">
          <div ref={stage} aria-busy={loading !== null} className="relative overflow-hidden rounded-2xl border border-border bg-muted/40 scroll-mt-24 scroll-mb-4">
            <video ref={video} playsInline muted className={`${photo} -scale-x-100 ${live ? "" : "hidden"}`} />
            <canvas ref={canvas} data-testid="result" onClick={pickAt} className={`${photo} cursor-pointer ${hand && !live && !preview ? "" : "hidden"}`} />
            {preview && !live && <img src={preview} alt="" className={photo} />}
            {!hand && !live && !preview && (
              <div className="aspect-[4/3] grid place-items-center p-6 text-center font-body text-muted-foreground">
                <div>
                  <ImagePlus className="w-10 h-10 mx-auto mb-3 opacity-50" aria-hidden />
                  Your hand photo will appear here.
                  <span className="block text-sm mt-1">Show the backs of your nails, in good light.</span>
                </div>
              </div>
            )}
            {loading && (
              <div data-testid="loading" className="absolute inset-0 grid place-items-center bg-background/60 backdrop-blur-[2px] p-6 animate-in fade-in duration-200">
                <div className="rounded-2xl bg-background/95 shadow-lg px-6 py-5 text-center font-body max-w-xs">
                  <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin motion-reduce:animate-none text-primary" aria-hidden />
                  <p className="font-medium">{loading}</p>
                  {slow && <p className="text-sm text-muted-foreground mt-1">Still working. The first photo in a while can take about 30 seconds.</p>}
                </div>
              </div>
            )}
            {drawing && !loading && (
              <div className="absolute top-3 right-3 flex items-center gap-2 rounded-full bg-background/90 shadow px-3 py-1.5 font-body text-sm">
                <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden /> Updating…
              </div>
            )}
          </div>
          <p className="mt-3 font-body text-sm text-muted-foreground" role="status" data-testid="status">{status}</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {ownCamera
              ? upload(<><Camera className="w-4 h-4" aria-hidden />{hand ? "Retake photo" : "Take a photo"}</>, "hand-camera", acceptHandPhoto, { camera: true, look: pill(!hand) })
              : live
              ? <button type="button" className={pill(true)} disabled={busy !== null} onClick={() => void takePhoto()}>Take photo</button>
              : <button type="button" className={pill(!hand)} disabled={busy !== null} onClick={() => void startCamera()}>{hand ? "Retake with camera" : "Start camera"}</button>}
            {live
              ? <button type="button" className={pill(false)} disabled={busy !== null} onClick={stopCamera}>Cancel</button>
              : upload(hand ? "Upload another" : "Upload a hand photo", "hand-file", acceptHandPhoto)}
            {hand && !live && <button type="button" className={pill(false)} disabled={busy !== null} onClick={clearHand}>Clear photo</button>}
            {hand && design && !live && <>
              <button type="button" className={pill(showPhoto)} aria-pressed={showPhoto} disabled={busy !== null} onClick={() => setShowPhoto(!showPhoto)}>Original photo</button>
              <button type="button" className={pill(false)} disabled={busy !== null} onClick={() => void savePicture()}>Save picture</button>
              <button type="button" className={pill(false)} disabled={busy !== null} onClick={() => void exportData()}>Export data</button>
            </>}
          </div>
        </section>

        <div className="space-y-4">
          {hand && (
            <section className={card}>
              <h2 className={heading}>Nails</h2>
              <div className="flex flex-wrap gap-2">
                {kept.map((i) => (
                  <button key={i} type="button" className={pill(picked === i)} aria-pressed={picked === i} onClick={() => setPicked(picked === i ? null : i)}>{nailName(i)}</button>
                ))}
              </div>
              {picked === null && kept.length > 0 && <p className="mt-3 font-body text-sm text-muted-foreground">Pick a nail to adjust it, or to remove one that isn't a nail.</p>}
              {picked !== null && hand.nails[picked] && (
                <div className="mt-4 space-y-3 font-body text-sm">
                  {design && (
                    <label className="block">Sideways roll: {Math.round(((rolls[picked] ?? hand.nails[picked].fit.roll) * 180) / Math.PI)}°
                      <input type="range" min={-60} max={60} step={5} className="w-full accent-primary"
                        value={Math.round(((rolls[picked] ?? hand.nails[picked].fit.roll) * 180) / Math.PI)}
                        onChange={(e) => setRolls({ ...rolls, [picked]: (Number(e.target.value) * Math.PI) / 180 })} />
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {design && <button type="button" className={pill(false)} onClick={() => setSwaps({ ...swaps, [picked]: ((swaps[picked] ?? assigned[picked]) + 1) % textures.length })}>Use next nail design</button>}
                    <button type="button" className={`${pill(false)} inline-flex items-center gap-2 text-destructive`} onClick={() => removeNail(picked)}><Trash2 className="w-4 h-4" aria-hidden />Remove {nailName(picked)}</button>
                  </div>
                </div>
              )}
              {removed.length > 0 && (
                <button type="button" className="mt-3 font-body text-sm underline underline-offset-4" onClick={() => setRemoved(removed.slice(0, -1))}>
                  Bring back {nailName(removed[removed.length - 1])}
                </button>
              )}
            </section>
          )}

          <section className={card}>
            <h2 className={heading}>Design</h2>
            {designSrc && (
              <div className="flex items-center gap-3 mb-4">
                <img src={designSrc} alt="Your chosen design" className="w-20 h-20 rounded-xl object-cover" />
                <div className="flex flex-wrap gap-2">
                  {design && <button type="button" className={pill(false)} disabled={busy !== null} onClick={() => setDesign(design.turn())}>Turn around</button>}
                  <button type="button" className={pill(false)} disabled={busy !== null} onClick={clearDesign}>Remove design</button>
                </div>
              </div>
            )}
            {upload(<><ImagePlus className="w-4 h-4" aria-hidden />{design ? "Upload another design" : "Upload a design photo"}</>, "design-file", (file) => void chooseDesign(file), { look: `${pill(!design)} w-full` })}
            <form className="mt-4 font-body text-sm" onSubmit={(e) => { e.preventDefault(); void chooseLink(); }}>
              <label htmlFor="design-link">Or paste a Pinterest link</label>
              <div className="flex gap-2 mt-1">
                {/* Not type="url": sharing from the app puts words around the link. */}
                <input id="design-link" inputMode="url" autoComplete="off" autoCapitalize="none" placeholder="Pin link" value={link} onChange={(e) => setLink(e.target.value)}
                  className="min-w-0 flex-1 rounded-full border border-border bg-background px-4 py-2 text-base" />
                <button type="submit" className={pill(false)} disabled={busy !== null || !link.trim()}>Get</button>
              </div>
            </form>
          </section>

          {SHOW_PRESS_ONS && <section className={card}>
            <h2 className={heading}>How you'd wear it</h2>
            <div className="flex gap-2">
              <button type="button" className={`${pill(mode === "press-on")} flex-1`} aria-pressed={mode === "press-on"} onClick={() => setMode("press-on")}>Press-on</button>
              <button type="button" className={`${pill(mode === "painted")} flex-1`} aria-pressed={mode === "painted"} onClick={() => setMode("painted")}>Painted</button>
            </div>
            {mode === "painted" && <p className="mt-4 font-body text-sm text-muted-foreground">Keeps your own nail length. If your nails are long enough, they are filed to the design's shape.</p>}
            {mode === "press-on" && (
              <div className="flex gap-3 mt-4">
                <label className="flex-1 font-body text-sm">Shape
                  <select value={shape} onChange={(e) => setShape(e.target.value as NailShape | "design")} className={field}>
                    <option value="design">Same as design</option>
                    {shapes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </label>
                {shape !== "design" && <label className="flex-1 font-body text-sm">Length
                  <select value={length} onChange={(e) => setLength(e.target.value as NailLength)} className={`${field} capitalize`}>
                    {LENGTHS.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </label>}
              </div>
            )}
          </section>}
        </div>
      </div>
    </PageShell>
  );
};

export default NailTryOnLab;
