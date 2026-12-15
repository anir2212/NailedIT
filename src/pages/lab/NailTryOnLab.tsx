import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { classifyCameraError } from "@/features/vision/cameraSupport";
import { toast } from "sonner";
import PageShell from "@/components/layout/PageShell";
import { shapes } from "@/data/nailOptions";
import { assignDesigns, designNails, findNails, toWorkingCanvas, turnDesign, type NailPhoto } from "@/features/nailpaint/findNails";
import { readLook, readWhite } from "@/features/nailpaint/handPhoto";
import { GUIDE, measurePixels } from "@/features/nailpaint/pixelData";
import { toPhoto } from "@/features/nailpaint/nailSurface";
import { CHRISTMAS, readDrawnDesign } from "@/features/nailpaint/drawnDesigns";
import { readForm, turnTexture, unrollDesign, wearDesign, WHITE_PAINT, type DesignTexture, type Finish, type WearMode } from "@/features/nailpaint/nailTryOn";
import { fileToDataUrl, loadImage } from "@/lib/image";
import { saveFile, zip } from "@/lib/zip";
import type { Finger, NailLength, NailShape } from "@/types/nails";
import abstractArt from "@/assets/design-abstract.jpg";
import cherryArt from "@/assets/seasonal-cherry.jpg";
import daisyArt from "@/assets/floral-daisy.jpg";
import frenchArt from "@/assets/french-double.jpg";
import goldArt from "@/assets/marble-black-gold.jpg";
import marbleArt from "@/assets/design-marble.jpg";

// Lab: wear any photographed nail design on a photo of your own hand. Needs the
// local model server, so it is not linked from the shop.

/** Pinterest links: the dev server answers locally; the hosted site sets this to the Modal deployment. */
const DESIGN_LINK_SERVER = ((import.meta.env.VITE_DESIGN_LINK_URL as string | undefined) ?? "").replace(/\/$/, "");
const SAMPLES = [
  { name: "Daisy", src: daisyArt },
  { name: "Abstract", src: abstractArt },
  { name: "Double French", src: frenchArt },
  { name: "Cherry", src: cherryArt },
  { name: "White marble", src: marbleArt },
  { name: "Black and gold", src: goldArt },
];

/** One texture per design nail, whether copied from a photo or drawn. */
interface Design {
  nails: { finger: Finger | null; texture: DesignTexture }[];
  turn: () => Design;
}
const photoDesign = (photo: NailPhoto): Design => {
  const fits = photo.nails.map((n) => n.fit);
  const form = readForm(fits);
  const white = WHITE_PAINT * readWhite(photo.image, fits);
  return {
    nails: photo.nails.map((n) => ({ finger: n.finger, texture: { ...unrollDesign(photo.image, n.fit), form, white, turned: n.finger === "Thumb" } })),
    turn: () => photoDesign(turnDesign(photo)),
  };
};
const drawnDesign = (nails: Design["nails"]): Design => ({
  nails,
  turn: () => drawnDesign(nails.map((n) => ({ ...n, texture: turnTexture(n.texture) }))),
});
const LENGTHS: NailLength[] = ["short", "medium", "long"];

const readPhoto = async (src: string) => {
  const el = await loadImage(src);
  return findNails(toWorkingCanvas(el, el.naturalWidth, el.naturalHeight));
};

const LOOKS: { id: Finish; label: string; file: string }[] = [
  { id: "real", label: "Realistic", file: "realistic" },
  { id: "natural", label: "New", file: "new" },
  { id: "crisp", label: "Previous", file: "previous" },
];

const toPng = (image: ImageData) =>
  new Promise<Blob>((resolve, reject) => {
    const el = document.createElement("canvas");
    el.width = image.width;
    el.height = image.height;
    el.getContext("2d")?.putImageData(image, 0, 0);
    el.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be saved."))), "image/png");
  });
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const stamp = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()].map((v) => String(v).padStart(2, "0")).join("");
};

const pill = (on: boolean) =>
  `px-4 py-2 rounded-full font-body text-sm border transition-colors ${on ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border"}`;

const NailTryOnLab = () => {
  const [design, setDesign] = useState<Design | null>(null);
  const [designSrc, setDesignSrc] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [hand, setHand] = useState<NailPhoto | null>(null);
  const [mode, setMode] = useState<WearMode>("press-on");
  const [shape, setShape] = useState<NailShape | "design">("design");
  const [length, setLength] = useState<NailLength>("medium");
  const [finish, setFinish] = useState<Finish>("real");
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  // Phones and tablets use their own camera app: a web page only gets video
  // frames, which are smaller and noisier than a real photo.
  const [ownCamera] = useState(() => matchMedia("(pointer: coarse)").matches);
  const [picked, setPicked] = useState<number | null>(null);
  const [rolls, setRolls] = useState<Record<number, number>>({});
  const [swaps, setSwaps] = useState<Record<number, number>>({});
  const [showPhoto, setShowPhoto] = useState(false);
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

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    try {
      await work();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try another photo.");
    } finally {
      setBusy(null);
    }
  };
  const wearPhoto = async (src: string) => {
    const found = await readPhoto(src);
    if (!found.nails.length) throw new Error("No nails found in that design photo. Use one where the nails are clearly visible.");
    setDesign(photoDesign(designNails(found)));
    setDesignSrc(src);
    setSwaps({});
  };
  const chooseDesign = (src: string) => run("Reading the design…", () => wearPhoto(src));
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
  const chooseDrawn = () =>
    run("Reading the design…", async () => {
      setDesign(drawnDesign(await readDrawnDesign(CHRISTMAS)));
      setDesignSrc(CHRISTMAS.name);
      setSwaps({});
    });
  const acceptHand = (found: NailPhoto) => {
    if (!found.nails.length) throw new Error("No nails found. Move closer, add light, and show the backs of your nails.");
    setHand(found);
    setRolls({});
    setSwaps({});
    setPicked(null);
  };
  /** Back to an empty hand. The chosen design and how it is worn stay. */
  const clearHand = () => {
    stopCamera();
    setHand(null);
    setRolls({});
    setSwaps({});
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
    run("Finding your nails…", async () => {
      const el = video.current;
      if (!el) return;
      const shot = toWorkingCanvas(el, el.videoWidth, el.videoHeight);
      stopCamera();
      acceptHand(await findNails(shot));
    });

  const textures = useMemo(() => design?.nails.map((n) => n.texture) ?? [], [design]);
  const assigned = useMemo(() => (hand && design ? assignDesigns(hand.nails, design.nails) : []), [hand, design]);

  const looks = useMemo(() => (hand ? readLook(hand.image, hand.nails.map((n) => n.fit)) : []), [hand]);

  const wear = useCallback((on: NailPhoto, shine: Finish) => {
    const out = new ImageData(new Uint8ClampedArray(on.image.data), on.image.width, on.image.height);
    on.nails.forEach((nail, i) => {
      const texture = textures[swaps[i] ?? assigned[i]];
      if (texture) wearDesign(on.image, out, nail.mask, { ...nail.fit, roll: rolls[i] ?? nail.fit.roll }, texture, { mode, shape, length, shading: 0.8, look: looks[i], finish: shine });
    });
    return out;
  }, [looks, textures, assigned, swaps, rolls, mode, shape, length]);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !hand) return;
    ctx.canvas.width = hand.image.width;
    ctx.canvas.height = hand.image.height;
    ctx.putImageData(showPhoto ? hand.image : wear(hand, finish), 0, 0);
    if (picked !== null && hand.nails[picked]) {
      const { fit } = hand.nails[picked];
      const c = toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2);
      ctx.strokeStyle = "#00c2ff";
      ctx.lineWidth = Math.max(2, hand.image.width / 600);
      ctx.beginPath();
      ctx.arc(c.x, c.y, fit.length * 0.95, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [hand, wear, picked, showPhoto, finish]);

  const savePicture = () =>
    run("Saving the picture…", async () => {
      if (hand) saveFile(await toPng(showPhoto ? hand.image : wear(hand, finish)), `nail-try-on-${stamp()}.png`);
    });
  const exportData = () =>
    run("Collecting the pixels…", async () => {
      if (!hand) return;
      // Lets the message appear before the slow part.
      await new Promise((done) => setTimeout(done, 50));
      const looked = LOOKS.map(({ id, file }) => ({ name: file, image: wear(hand, id) }));
      const nails = hand.nails.map((n, i) => ({ name: n.finger ?? `Nail ${i + 1}`, mask: n.mask, fit: { ...n.fit, roll: rolls[i] ?? n.fit.roll } }));
      const { csv, summary } = measurePixels(hand.image, nails, looked);
      const settings = {
        saved_at: new Date().toISOString(), width: hand.image.width, height: hand.image.height, worn_as: mode, look_on_screen: LOOKS.find((l) => l.id === finish)?.file,
        ...(mode === "press-on" ? { shape, ...(shape === "design" ? {} : { length }) } : {}),
      };
      const light = looks.map((l, i) => ({ nail: nails[i].name, photo_blur_px: l.blur, photo_noise: l.noise?.strength, photo_white: l.white, light_hardness: l.hardness, own_reflection_found: !!l.mirror }));
      const text = (value: string) => new TextEncoder().encode(value);
      saveFile(await zip([
        { name: "read-me.txt", data: text(GUIDE) },
        { name: "summary.json", data: text(JSON.stringify({ settings, nails: summary.map((n, i) => ({ ...n, light: light[i] })) }, null, 2)) },
        { name: "pixels.csv", data: await bytesOf(csv) },
        { name: "photo.png", data: await bytesOf(await toPng(hand.image)) },
        ...(await Promise.all(looked.map(async ({ name, image }) => ({ name: `${name}.png`, data: await bytesOf(await toPng(image)) })))),
      ]), `nail-data-${stamp()}.zip`);
    });

  const acceptHandPhoto = (src: string) => {
    stopCamera();
    void run("Finding your nails…", async () => acceptHand(await readPhoto(src)));
  };
  const upload = (label: string, testId: string, onPick: (src: string) => void, camera = false, main = false) => (
    <label className={`${pill(main)} inline-block cursor-pointer focus-within:ring-2 focus-within:ring-ring`}>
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
          if (file) void fileToDataUrl(file, 4096, 0.95).then(onPick, () => toast.error("That file could not be opened as a photo."));
        }}
      />
    </label>
  );

  return (
    <PageShell eyebrow="Prototype" title="Wear a design" intro="Choose a design, take a photo of your hand, and see it on your nails." width="wide">
      <p className="min-h-6 mb-4 flex items-center gap-2 font-body text-sm" role="status" data-testid="status">
        {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> {busy}</> : hand && design ? `${hand.nails.length} nails found.` : hand ? "Now choose a design." : design ? "Now add a photo of your hand." : "Choose a design and add a photo of your hand."}
      </p>
      <div className="grid lg:grid-cols-[320px_1fr] gap-6 items-start">
        <div className="space-y-6">
          <section>
            <h2 className="font-display text-xl font-bold mb-3">Design</h2>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {SAMPLES.map((s) => (
                <button key={s.name} type="button" disabled={busy !== null} aria-pressed={designSrc === s.src} onClick={() => void chooseDesign(s.src)}
                  className={`rounded-xl overflow-hidden border-2 ${designSrc === s.src ? "border-primary" : "border-transparent"}`}>
                  <img src={s.src} alt={s.name} className="aspect-square object-cover w-full" />
                </button>
              ))}
            </div>
            <button type="button" disabled={busy !== null} aria-pressed={designSrc === CHRISTMAS.name} onClick={() => void chooseDrawn()}
              className={`w-full mb-3 flex items-center gap-2 p-2 rounded-xl border-2 text-left font-body text-sm ${designSrc === CHRISTMAS.name ? "border-primary" : "border-border"}`}>
              {[...new Set(CHRISTMAS.nails.map((n) => n.art))].map((src) => <img key={src} src={src} alt="" className="h-12 rounded-md" />)}
              {CHRISTMAS.name}
            </button>
            <form className="mb-3 font-body text-sm" onSubmit={(e) => { e.preventDefault(); void chooseLink(); }}>
              <label htmlFor="design-link">Pinterest link</label>
              <div className="flex gap-2 mt-1">
                {/* Not type="url": sharing from the app puts words around the link. */}
                <input id="design-link" inputMode="url" autoComplete="off" autoCapitalize="none" placeholder="Paste a pin's link" value={link} onChange={(e) => setLink(e.target.value)}
                  className="min-w-0 flex-1 rounded-full border border-border bg-background px-4 py-2 text-base" />
                <button type="submit" className={pill(false)} disabled={busy !== null || !link.trim()}>Get design</button>
              </div>
            </form>
            <div className="flex flex-wrap gap-2">
              {upload("Use my own design photo", "design-file", (src) => void chooseDesign(src))}
              {design && <button type="button" className={pill(false)} onClick={() => setDesign(design.turn())}>Turn design around</button>}
              {design && <button type="button" className={pill(false)} disabled={busy !== null} onClick={clearDesign}>New design</button>}
            </div>
          </section>
          <section>
            <h2 className="font-display text-xl font-bold mb-3">How you'd wear it</h2>
            <div className="flex gap-2 mb-3">
              <button type="button" className={pill(mode === "press-on")} aria-pressed={mode === "press-on"} onClick={() => setMode("press-on")}>Press-on</button>
              <button type="button" className={pill(mode === "painted")} aria-pressed={mode === "painted"} onClick={() => setMode("painted")}>Painted</button>
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-3 font-body text-sm" role="group" aria-label="Look">
              Look
              {LOOKS.map(({ id, label }) => (
                <button key={id} type="button" className={pill(finish === id)} aria-pressed={finish === id} onClick={() => setFinish(id)}>{label}</button>
              ))}
            </div>
            {mode === "painted" && <p className="font-body text-sm text-muted-foreground">Keeps your own nail length. If your nails are long enough, they are filed to the design's shape.</p>}
            {mode === "press-on" && (
              <div className="flex gap-3">
                <label className="font-body text-sm">Shape
                  <select value={shape} onChange={(e) => setShape(e.target.value as NailShape | "design")} className="block mt-1 rounded-lg border border-border bg-background px-3 py-2">
                    <option value="design">Same as design</option>
                    {shapes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </label>
                {shape !== "design" && <label className="font-body text-sm">Length
                  <select value={length} onChange={(e) => setLength(e.target.value as NailLength)} className="block mt-1 rounded-lg border border-border bg-background px-3 py-2 capitalize">
                    {LENGTHS.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </label>}
              </div>
            )}
          </section>
          {hand && design && (
            <section>
              <h2 className="font-display text-xl font-bold mb-3">Adjust a nail</h2>
              <div className="flex flex-wrap gap-2 mb-3">
                {hand.nails.map((n, i) => (
                  <button key={i} type="button" className={pill(picked === i)} aria-pressed={picked === i} onClick={() => setPicked(picked === i ? null : i)}>{n.finger ?? `Nail ${i + 1}`}</button>
                ))}
              </div>
              {picked !== null && hand.nails[picked] && (
                <div className="space-y-3 font-body text-sm">
                  <label className="block">Sideways roll: {Math.round(((rolls[picked] ?? hand.nails[picked].fit.roll) * 180) / Math.PI)}°
                    <input type="range" min={-60} max={60} step={5} className="w-full"
                      value={Math.round(((rolls[picked] ?? hand.nails[picked].fit.roll) * 180) / Math.PI)}
                      onChange={(e) => setRolls({ ...rolls, [picked]: (Number(e.target.value) * Math.PI) / 180 })} />
                  </label>
                  <button type="button" className={pill(false)} onClick={() => setSwaps({ ...swaps, [picked]: ((swaps[picked] ?? assigned[picked]) + 1) % textures.length })}>Use next nail design</button>
                </div>
              )}
            </section>
          )}
        </div>
        <section>
          <div className="flex flex-wrap gap-2 mb-3">
            {ownCamera
              ? upload(hand ? "Retake photo" : "Take a photo", "hand-camera", acceptHandPhoto, true, !hand)
              : live
              ? <button type="button" className={pill(true)} disabled={busy !== null} onClick={() => void takePhoto()}>Take photo</button>
              : <button type="button" className={pill(!hand)} disabled={busy !== null} onClick={() => void startCamera()}>{hand ? "Retake with camera" : "Start camera"}</button>}
            {upload("Use a hand photo", "hand-file", acceptHandPhoto)}
            {hand && design && !live && <button type="button" className={pill(showPhoto)} aria-pressed={showPhoto} onClick={() => setShowPhoto(!showPhoto)}>Original photo</button>}
            {live && <button type="button" className={pill(false)} disabled={busy !== null} onClick={stopCamera}>Cancel</button>}
            {hand && !live && <button type="button" className={pill(false)} disabled={busy !== null} onClick={clearHand}>New hand photo</button>}
            {hand && design && !live && <button type="button" className={pill(false)} disabled={busy !== null} onClick={() => void savePicture()}>Save picture</button>}
            {hand && design && !live && <button type="button" className={pill(false)} disabled={busy !== null} onClick={() => void exportData()}>Export data</button>}
          </div>
          <video ref={video} playsInline muted className={`w-full rounded-2xl -scale-x-100 ${live ? "" : "hidden"}`} />
          <canvas ref={canvas} data-testid="result" className={`w-full rounded-2xl ${hand && !live ? "" : "hidden"}`} />
          {!hand && !live && <div className="aspect-video rounded-2xl border border-dashed border-border grid place-items-center font-body text-muted-foreground p-6 text-center">Your hand photo will appear here.</div>}
        </section>
      </div>
    </PageShell>
  );
};

export default NailTryOnLab;
