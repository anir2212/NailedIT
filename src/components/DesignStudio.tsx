import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Upload, X, Check, Sparkles, Heart, Crop } from "lucide-react";
import { toast } from "sonner";
import { designFamilies } from "@/data/designVariants";
import { useConfigurator } from "@/store/configurator";
import { useAccount } from "@/store/account";
import { fileToDataUrl } from "@/lib/image";
import UploadCropDialog from "@/components/configurator/UploadCropDialog";
import type { NailArt } from "@/types/nails";
import type { DesignChoice } from "@/types/order";

export type { DesignChoice };

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const DesignStudio = () => {
  const selected = useConfigurator((s) => s.design);
  const onSelect = useConfigurator((s) => s.setDesign);
  const saveDesign = useAccount((s) => s.saveDesign);
  const custom = selected?.type === "custom" ? selected : null;
  const customImage = custom?.image || null;
  const [note, setNote] = useState(custom?.note ?? "");
  const [cropSource, setCropSource] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const selectCustom = (art: NailArt | null, noteText: string) => {
    onSelect({
      type: "custom",
      name: art ? "Your Custom Design" : "Custom Design Request",
      image: art?.image ?? "",
      perFinger: art?.perFinger,
      note: noteText.trim() || undefined,
    });
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please upload an image file (PNG or JPG).");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error("That image is over 10MB. Please choose a smaller file.");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setCropSource(dataUrl);
    } catch {
      toast.error("We couldn't read that image. Please try a different file.");
    }
  };

  const handleCropDone = (art: NailArt) => {
    setCropSource(null);
    selectCustom(art, note);
    toast.success("Design added. Try it on in step 2!");
  };

  const clearCustom = () => {
    // Don't leave a removed upload selected in the order.
    if (custom) onSelect(null);
  };

  const saveNote = () => {
    if (!customImage && !note.trim()) {
      toast.error("Upload a design or describe what you'd like first.");
      return;
    }
    selectCustom(customImage ? { image: customImage, perFinger: custom?.perFinger } : null, note);
    toast.success(customImage ? "Notes added to your custom design." : "Custom design request saved.");
  };

  const saveToMyDesigns = () => {
    if (!custom) return;
    saveDesign({
      kind: custom.image ? "upload" : "request",
      name: custom.name,
      image: custom.image,
      perFinger: custom.perFinger,
      note: custom.note,
    });
    toast.success("Saved to My Designs.");
  };

  return (
    <section id="design-studio" className="py-24 scroll-mt-16">
      <div className="container mx-auto px-6">
        <motion.div
          className="text-center mb-16"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">
            Step 1
          </p>
          <h2 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Choose Your Design
          </h2>
          <p className="text-muted-foreground font-body text-lg max-w-2xl mx-auto">
            Pick from our curated collection, or upload your own design and tell our nail artist exactly what you want.
          </p>
        </motion.div>

        {/* Preset designs grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 mb-12">
          {designFamilies.map((family, i) => {
            const isSelected = selected?.familySlug === family.slug;
            return (
              <motion.button
                key={family.slug}
                className={`relative group rounded-2xl overflow-hidden border-2 transition-all duration-300 ${
                  isSelected ? "border-primary shadow-lg scale-[1.02]" : "border-transparent hover:border-primary/30"
                }`}
                onClick={() => navigate(`/design/${family.slug}`)}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.05 }}
              >
                <div className="aspect-square overflow-hidden">
                  <img
                    src={family.heroImage}
                    alt={family.name}
                    className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                    loading="lazy"
                    width={512}
                    height={512}
                  />
                </div>
                <div className="absolute inset-0 bg-gradient-to-t from-foreground/60 via-transparent to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-4 text-left">
                  <p className="font-display font-semibold text-primary-foreground text-lg">{family.name}</p>
                </div>
                <AnimatePresence>
                  {isSelected && (
                    <motion.div
                      className="absolute top-3 right-3 w-8 h-8 rounded-full gradient-coral flex items-center justify-center"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      exit={{ scale: 0 }}
                    >
                      <Check className="w-4 h-4 text-primary-foreground" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.button>
            );
          })}
        </div>

        {/* Custom upload */}
        <motion.div
          className="max-w-4xl mx-auto grid md:grid-cols-2 gap-6 items-start"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
        >
        {/* Left side text */}
        <div>

          {customImage ? (
            <div className="relative rounded-2xl overflow-hidden border-2 border-primary">
              <img src={customImage} alt="Your custom design" className="w-full aspect-square object-cover" />
              <button
                onClick={clearCustom}
                aria-label="Remove uploaded design"
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-foreground/70 flex items-center justify-center hover:bg-foreground/90 transition-colors"
              >
                <X className="w-4 h-4 text-background" />
              </button>
              <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-foreground/70 to-transparent">
                <p className="font-display font-semibold text-primary-foreground">Your Custom Design</p>
                {custom?.perFinger && (
                  <div className="flex gap-1.5 mt-2" aria-label="Per-finger crops">
                    {Object.entries(custom.perFinger).map(([finger, src]) => (
                      <img key={finger} src={src} alt={`${finger} crop`} className="w-6 h-9 object-cover rounded" />
                    ))}
                  </div>
                )}
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={() => setCropSource(customImage)}
                    className="flex items-center gap-1.5 text-xs font-body font-semibold bg-background/90 text-foreground px-3 py-1.5 rounded-full"
                  >
                    <Crop className="w-3.5 h-3.5" /> Re-crop
                  </button>
                  <button
                    onClick={saveToMyDesigns}
                    className="flex items-center gap-1.5 text-xs font-body font-semibold bg-background/90 text-foreground px-3 py-1.5 rounded-full"
                  >
                    <Heart className="w-3.5 h-3.5" /> Save to My Designs
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full aspect-video border-2 border-dashed border-primary/30 rounded-2xl flex flex-col items-center justify-center gap-3 hover:border-primary/60 hover:bg-primary/5 transition-all duration-300"
            >
              <Upload className="w-8 h-8 text-primary/60" />
              <span className="font-body text-muted-foreground">Upload your nail design</span>
              <span className="font-body text-xs text-muted-foreground/60">PNG, JPG up to 10MB</span>
            </button>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleUpload}
          />
          <UploadCropDialog source={cropSource} onCancel={() => setCropSource(null)} onDone={handleCropDone} />
          </div>



          {/* RIGHT SIDE → notes for the artist */}
            <div className="w-full border-2 border-primary/30 rounded-2xl p-4 flex flex-col gap-3">
              <p className="font-display font-semibold text-lg">
                Describe Your Design
              </p>
              <p className="text-sm text-muted-foreground font-body -mt-2">
                Colours, charms, finish, accent nails. Our nail artist reads this with your upload.
              </p>

              <textarea
                value={note}
                maxLength={1000}
                placeholder="e.g. pastel pink nails with gold accents and floral patterns..."
                className="w-full h-32 p-3 rounded-lg border border-primary/20 focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
                onChange={(e) => setNote(e.target.value)}
              />

              <button
                className="mt-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 transition"
                onClick={saveNote}
              >
                {customImage ? "Add notes to my design" : "Request this custom design"}
              </button>

              <div
                className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-dashed border-primary/30 text-sm text-muted-foreground font-body"
                aria-disabled="true"
              >
                <Sparkles className="w-4 h-4 text-primary/60" />
                AI design generation: coming soon
              </div>
            </div>

        </motion.div>
      </div>
    </section>
  );
};

export default DesignStudio;
