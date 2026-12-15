import { Link, useNavigate } from "react-router-dom";
import { ImageOff, ScanFace, Trash2 } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import AccountNav from "./AccountNav";
import { useAccount, type SavedDesign } from "@/store/account";
import { useConfigurator } from "@/store/configurator";

const kindLabel: Record<SavedDesign["kind"], string> = {
  catalog: "Catalog",
  upload: "Your upload",
  request: "Custom request",
  snapshot: "Try-on photo",
};

const MyDesignsPage = () => {
  const { savedDesigns, removeDesign } = useAccount();
  const setDesign = useConfigurator((s) => s.setDesign);
  const navigate = useNavigate();

  const use = (d: SavedDesign, to: string) => {
    setDesign({
      type: d.kind === "catalog" ? "preset" : "custom",
      name: d.name,
      image: d.image,
      perFinger: d.perFinger,
      note: d.note,
      familySlug: d.familySlug,
    });
    navigate(to, to === "/" ? { state: { scrollToNails: true } } : undefined);
  };

  return (
    <PageShell eyebrow="Account" title="My designs" width="wide">
      <AccountNav />
      {savedDesigns.length === 0 ? (
        <p className="font-body text-muted-foreground">
          Nothing saved yet. Tap <strong>Save</strong> on a design, save an upload, or save a try-on photo.{" "}
          <Link to="/#design-studio" className="text-primary underline">Browse designs</Link>
        </p>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
          {savedDesigns.map((d) => (
            <div key={d.id} className="glass-card rounded-2xl overflow-hidden flex flex-col">
              <div className="aspect-square bg-muted flex items-center justify-center">
                {d.image ? (
                  <img src={d.image} alt={d.name} className="w-full h-full object-cover" loading="lazy" />
                ) : (
                  <ImageOff className="w-8 h-8 text-muted-foreground" />
                )}
              </div>
              <div className="p-4 flex-1 flex flex-col gap-2">
                <p className="text-xs font-body font-semibold uppercase tracking-wider text-primary">{kindLabel[d.kind]}</p>
                <p className="font-display font-semibold leading-tight">{d.name}</p>
                {d.note && <p className="text-xs text-muted-foreground line-clamp-2">{d.note}</p>}
                <div className="mt-auto flex items-center gap-2 pt-2">
                  {d.kind !== "snapshot" && (
                    <>
                      <button
                        onClick={() => use(d, "/")}
                        className="flex-1 gradient-coral text-primary-foreground text-sm font-body font-semibold py-2 rounded-full"
                      >
                        Order
                      </button>
                      {d.image && (
                        <button
                          onClick={() => use(d, "/try-on")}
                          className="p-2 rounded-full border border-border hover:border-primary/40"
                          aria-label={`Try on ${d.name}`}
                        >
                          <ScanFace className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                  {d.kind === "snapshot" && (
                    <a
                      href={d.image}
                      download={`nailedit-tryon-${d.id.slice(0, 6)}.jpg`}
                      className="flex-1 text-center border-2 border-primary/40 text-sm font-body font-semibold py-2 rounded-full"
                    >
                      Download
                    </a>
                  )}
                  <button
                    onClick={() => removeDesign(d.id)}
                    className="p-2 rounded-full hover:bg-destructive/10"
                    aria-label={`Delete ${d.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
};

export default MyDesignsPage;
