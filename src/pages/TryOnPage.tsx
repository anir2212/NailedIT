import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Camera, Image as ImageIcon, Upload } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import { finishes, lengths, shapes } from "@/data/nailOptions";
import { designFamilies } from "@/data/designVariants";
import { useConfigurator } from "@/store/configurator";
import { useAccount } from "@/store/account";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import type { NailArt } from "@/types/nails";

const LiveTryOn = lazy(() => import("@/features/vision/LiveTryOn"));
const PhotoTryOn = lazy(() => import("@/features/vision/PhotoTryOn"));

const chip = (active: boolean) =>
  cn(
    "px-3 py-1.5 rounded-full text-sm font-body font-medium border-2 whitespace-nowrap transition-colors",
    active ? "border-primary bg-primary/10" : "border-border hover:border-primary/30",
  );

const TryOnPage = () => {
  const { design, shape, length, finish, setDesign, setShape, setLength, setFinish } = useConfigurator();
  const saveDesign = useAccount((s) => s.saveDesign);
  const [mode, setMode] = useState<"live" | "photo">("live");

  useEffect(() => {
    track("tryon_started", { mode });
  }, [mode]);

  const art: NailArt | null = design?.image ? { image: design.image, perFinger: design.perFinger } : null;
  // Catalog images are photos of hands, so the renderer samples their centre.
  // Uploads are used exactly as the customer cropped them.
  const artFit = design?.type === "custom" ? "full" : undefined;

  const onSnapshot = (dataUrl: string) => {
    saveDesign({ kind: "snapshot", name: `${design?.name ?? "Nude"} try-on`, image: dataUrl });
    toast.success("Saved to My Designs.");
  };

  return (
    <PageShell
      eyebrow="Try on"
      title="See them on your hand"
      intro="Hold your hand up with the back of your hand to the camera and fingers spread. Everything runs on your device; nothing is uploaded."
      width="wide"
    >
      <div className="grid lg:grid-cols-[1fr_320px] gap-6 items-start">
        <div className="space-y-4">
          <div className="flex gap-2" role="tablist" aria-label="Try-on mode">
            <button role="tab" aria-selected={mode === "live"} onClick={() => setMode("live")} className={chip(mode === "live")}>
              <Camera className="w-4 h-4 inline mr-1.5" /> Live camera
            </button>
            <button role="tab" aria-selected={mode === "photo"} onClick={() => setMode("photo")} className={chip(mode === "photo")}>
              <ImageIcon className="w-4 h-4 inline mr-1.5" /> Use a photo
            </button>
          </div>
          <div className="glass-card rounded-3xl p-3 sm:p-4">
            <Suspense fallback={<div className="aspect-[3/4] sm:aspect-video flex items-center justify-center text-muted-foreground font-body">Loading try-on…</div>}>
              {mode === "live" ? (
                <LiveTryOn
                  art={art}
                  shape={shape}
                  length={length}
                  finish={finish}
                  artFit={artFit}
                  onSnapshot={onSnapshot}
                  onFallback={() => setMode("photo")}
                />
              ) : (
                <PhotoTryOn art={art} artFit={artFit} shape={shape} length={length} finish={finish} onSnapshot={onSnapshot} />
              )}
            </Suspense>
          </div>
        </div>

        <aside className="glass-card rounded-3xl p-5 space-y-5">
          <div>
            <p className="text-xs font-body font-semibold uppercase tracking-widest text-muted-foreground mb-2">Design</p>
            {design ? (
              <div className="flex items-center gap-3">
                {design.image && <img src={design.image} alt="" className="w-12 h-12 rounded-xl object-cover" />}
                <p className="font-display font-semibold leading-tight">{design.name}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground font-body">No design picked: showing a nude polish.</p>
            )}
            <div className="flex gap-2 overflow-x-auto mt-3 pb-1" aria-label="Quick designs">
              {designFamilies.map((f) => {
                const v = f.variants[0];
                return (
                  <button
                    key={f.slug}
                    onClick={() => setDesign({ type: "preset", name: v.name, image: v.image, familySlug: f.slug })}
                    className={cn("shrink-0 w-12 h-12 rounded-xl overflow-hidden border-2", design?.image === v.image ? "border-primary" : "border-transparent")}
                    aria-label={`Try ${v.name}`}
                  >
                    <img src={v.image} alt="" className="w-full h-full object-cover" />
                  </button>
                );
              })}
            </div>
            <Link to="/#design-studio" className="inline-flex items-center gap-1.5 text-sm font-body font-semibold text-primary mt-3">
              <Upload className="w-4 h-4" /> Upload your own design
            </Link>
          </div>

          <div>
            <p className="text-xs font-body font-semibold uppercase tracking-widest text-muted-foreground mb-2">Shape</p>
            <div className="flex flex-wrap gap-2">
              {shapes.map((s) => (
                <button key={s.id} onClick={() => setShape(s.id)} className={chip(shape === s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-body font-semibold uppercase tracking-widest text-muted-foreground mb-2">Length</p>
            <div className="flex flex-wrap gap-2">
              {lengths.map((l) => (
                <button key={l.id} onClick={() => setLength(l.id)} className={chip(length === l.id)}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-body font-semibold uppercase tracking-widest text-muted-foreground mb-2">Finish</p>
            <div className="flex flex-wrap gap-2">
              {finishes.map((f) => (
                <button key={f.id} onClick={() => setFinish(f.id)} className={chip(finish === f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <Link
            to="/#your-sizes"
            className="block text-center gradient-coral text-primary-foreground font-body font-semibold py-3 rounded-full"
          >
            Love it? Choose sizes
          </Link>
        </aside>
      </div>
    </PageShell>
  );
};

export default TryOnPage;
