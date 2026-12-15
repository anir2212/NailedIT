import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Hand as HandIcon } from "lucide-react";
import { toast } from "sonner";
import PageShell from "@/components/layout/PageShell";
import { PhotoSizer, buildSizingProfile, type HandWidths, type PhotoSizerResult } from "@/features/sizing";
import { useAccount } from "@/store/account";
import { useConfigurator } from "@/store/configurator";
import { track } from "@/lib/analytics";
import { FINGERS, type Hand, type SizingProfile } from "@/types/nails";

const SizePage = () => {
  const [hand, setHand] = useState<Hand | null>(null);
  const [measured, setMeasured] = useState<Partial<Record<Hand, HandWidths>>>({});
  const [result, setResult] = useState<{ profile: SizingProfile; notes: string[] } | null>(null);
  const setSizingProfile = useAccount((s) => s.setSizingProfile);
  const applySizingProfile = useConfigurator((s) => s.applySizingProfile);

  const handleComplete = (r: PhotoSizerResult) => {
    const next = { ...measured, [r.hand]: r.widthsMm };
    setMeasured(next);
    const built = buildSizingProfile(next);
    setResult(built);
    setSizingProfile(built.profile);
    applySizingProfile(built.profile);
    setHand(null);
    track("size_completed", { method: "photo", hands: Object.keys(next).length });
    toast.success("Sizes saved to your profile and applied to your set.");
  };

  const otherHand: Hand | null = measured.right && !measured.left ? "left" : measured.left && !measured.right ? "right" : null;

  return (
    <PageShell
      eyebrow="Fit"
      title="Find your size"
      intro="Measure all your nails in about two minutes with a photo and any bank card. The photo stays on your device."
      width="narrow"
    >
      {hand ? (
        <div className="glass-card rounded-3xl p-4 sm:p-6">
          <PhotoSizer hand={hand} onComplete={handleComplete} onCancel={() => setHand(null)} />
        </div>
      ) : result ? (
        <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 text-green-600" />
            <h2 className="font-display text-2xl font-bold">Your sizes</h2>
          </div>
          <table className="w-full text-sm font-body">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 font-medium">Finger</th>
                <th className="py-2 font-medium">Left</th>
                <th className="py-2 font-medium">Right</th>
              </tr>
            </thead>
            <tbody>
              {FINGERS.map((f) => (
                <tr key={f} className="border-t border-border/40">
                  <td className="py-2">{f}</td>
                  {(["left", "right"] as const).map((h) => {
                    const spare = result.profile.spares.find((s) => s.hand === h && s.finger === f);
                    return (
                      <td key={h} className="py-2 font-semibold">
                        {result.profile[h][f]}
                        {spare && <span className="ml-2 text-xs font-normal text-primary">+ spare {spare.size}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {result.notes.length > 0 && (
            <ul className="text-sm text-muted-foreground font-body list-disc pl-5 space-y-1">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              to="/#your-sizes"
              className="gradient-coral text-primary-foreground font-body font-semibold px-6 py-3 rounded-full text-center"
            >
              Continue to my set
            </Link>
            {otherHand && (
              <button
                onClick={() => setHand(otherHand)}
                className="border-2 border-primary/40 font-body font-semibold px-6 py-3 rounded-full hover:bg-primary/5"
              >
                Also measure my {otherHand} hand
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="glass-card rounded-3xl p-6 sm:p-8">
            <h2 className="font-display text-2xl font-bold mb-2">Measure with a photo</h2>
            <p className="text-muted-foreground font-body mb-6">
              Lay your hand flat next to a bank card, take a photo from directly above, then tap the card corners and the
              edges of each nail. We add a small allowance for nail curve, and include a free spare for any nail that's a
              tight fit.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              {(["right", "left"] as const).map((h) => (
                <button
                  key={h}
                  onClick={() => setHand(h)}
                  className="inline-flex items-center justify-center gap-2 gradient-coral text-primary-foreground font-body font-semibold px-6 py-3 rounded-full"
                >
                  <HandIcon className="w-4 h-4" />
                  Start with my {h} hand
                </button>
              ))}
            </div>
          </div>
          <div className="glass-card rounded-3xl p-6 sm:p-8">
            <h2 className="font-display text-2xl font-bold mb-2">Prefer the chart?</h2>
            <p className="text-muted-foreground font-body mb-4">
              Measure the widest part of each nail with a soft tape and pick sizes on the design page.
            </p>
            <Link to="/#your-sizes" className="font-body font-semibold text-primary underline underline-offset-4">
              Pick sizes from the chart
            </Link>
          </div>
          <p className="text-sm text-muted-foreground font-body">
            Not sure it fits? Every set is covered by our <Link to="/fit-guarantee" className="text-primary underline">Fit Guarantee</Link>.
          </p>
        </div>
      )}
    </PageShell>
  );
};

export default SizePage;
