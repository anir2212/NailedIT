import { useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { cropToDataUrl } from "@/lib/image";
import { FINGERS, type Finger, type NailArt } from "@/types/nails";
import { cn } from "@/lib/utils";

interface UploadCropDialogProps {
  /** Full uploaded image (data URL). Null closes the dialog. */
  source: string | null;
  onCancel: () => void;
  onDone: (art: NailArt) => void;
}

/** Nail-shaped crop frame (width / height). */
const NAIL_ASPECT = 0.62;

type Mode = "whole" | "single" | "per-finger";

const UploadCropDialog = ({ source, onCancel, onDone }: UploadCropDialogProps) => {
  const [mode, setMode] = useState<Mode>("whole");
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [fingerIndex, setFingerIndex] = useState(0);
  const [perFinger, setPerFinger] = useState<Partial<Record<Finger, string>>>({});
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setMode("whole");
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setArea(null);
    setFingerIndex(0);
    setPerFinger({});
  };

  const close = () => {
    reset();
    onCancel();
  };

  const finish = (art: NailArt) => {
    reset();
    onDone(art);
  };

  const confirm = async () => {
    if (!source) return;
    if (mode === "whole") return finish({ image: source });
    if (!area) return;
    setBusy(true);
    try {
      const cropped = await cropToDataUrl(source, area);
      if (mode === "single") return finish({ image: cropped });
      const finger = FINGERS[fingerIndex];
      const next = { ...perFinger, [finger]: cropped };
      setPerFinger(next);
      if (fingerIndex < FINGERS.length - 1) {
        setFingerIndex(fingerIndex + 1);
        setZoom(1);
      } else {
        finish({ image: source, perFinger: next });
      }
    } catch {
      toast.error("Could not crop that image. Please try another one.");
    } finally {
      setBusy(false);
    }
  };

  const finger = FINGERS[fingerIndex];
  const primaryLabel =
    mode === "whole"
      ? "Use this design"
      : mode === "single"
        ? "Use this crop on all nails"
        : fingerIndex < FINGERS.length - 1
          ? `Save ${finger}, next: ${FINGERS[fingerIndex + 1]}`
          : "Save Pinky and finish";

  return (
    <Dialog open={source !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Fit your design to the nail</DialogTitle>
          <DialogDescription>
            Choose how your artwork goes on each nail. You can preview it on your hand in the try-on.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="How to use the image">
          {(
            [
              ["whole", "Whole image"],
              ["single", "Crop one nail"],
              ["per-finger", "Crop each finger"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="radio"
              aria-checked={mode === id}
              onClick={() => {
                setMode(id);
                setFingerIndex(0);
                setPerFinger({});
              }}
              className={cn(
                "rounded-xl border-2 px-2 py-2 text-sm font-body font-medium",
                mode === id ? "border-primary bg-primary/10" : "border-border hover:border-primary/30",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {source && mode === "whole" && (
          <img src={source} alt="Your uploaded design" className="w-full max-h-80 object-contain rounded-xl bg-muted" />
        )}

        {source && mode !== "whole" && (
          <>
            {mode === "per-finger" && (
              <p className="text-sm font-body">
                Crop for your <strong>{finger}</strong> ({fingerIndex + 1} of {FINGERS.length})
              </p>
            )}
            <div className="relative w-full h-72 rounded-xl overflow-hidden bg-muted">
              <Cropper
                image={source}
                crop={crop}
                zoom={zoom}
                aspect={NAIL_ASPECT}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={(_, pixels) => setArea(pixels)}
              />
            </div>
            <label className="flex items-center gap-3 text-sm font-body">
              Zoom
              <Slider value={[zoom]} min={1} max={4} step={0.05} onValueChange={([z]) => setZoom(z)} />
            </label>
            {mode === "per-finger" && Object.keys(perFinger).length > 0 && (
              <div className="flex gap-2" aria-label="Finished crops">
                {FINGERS.filter((f) => perFinger[f]).map((f) => (
                  <img key={f} src={perFinger[f]} alt={`${f} crop`} className="w-8 h-12 object-cover rounded-md" />
                ))}
              </div>
            )}
          </>
        )}

        <div className="flex gap-3 justify-end">
          <button onClick={close} className="px-5 py-2.5 rounded-full border border-border font-body text-sm">
            Cancel
          </button>
          <button
            onClick={confirm}
            disabled={busy}
            className="px-5 py-2.5 rounded-full gradient-coral text-primary-foreground font-body font-semibold text-sm disabled:opacity-50"
          >
            {primaryLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default UploadCropDialog;
