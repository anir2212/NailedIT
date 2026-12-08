import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Upload, X, Check, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { designFamilies } from "@/data/designVariants";

export interface DesignChoice {
  type: "preset" | "custom";
  name: string;
  /** Empty for a text-only custom request (no uploaded image yet). */
  image: string;
  /** Free-text notes for the nail artist. */
  note?: string;
}

interface DesignStudioProps {
  onSelect: (design: DesignChoice | null) => void;
  selected: DesignChoice | null;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const DesignStudio = ({ onSelect, selected }: DesignStudioProps) => {
  // Restore an existing custom selection when returning to this page.
  const [customImage, setCustomImage] = useState<string | null>(
    selected?.type === "custom" && selected.image ? selected.image : null,
  );
  const [note, setNote] = useState(selected?.type === "custom" ? selected.note ?? "" : "");
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // Blob URLs are revoked only when replaced or removed (not on unmount),
  // because the selected design is still shown in the order after navigation.
  const releaseImage = (url: string | null) => {
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
  };

  const selectCustom = (image: string | null, noteText: string) => {
    onSelect({
      type: "custom",
      name: image ? "Your Custom Design" : "Custom Design Request",
      image: image ?? "",
      note: noteText.trim() || undefined,
    });
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please upload an image file (PNG or JPG).");
      e.target.value = "";
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error("That image is over 10MB. Please choose a smaller file.");
      e.target.value = "";
      return;
    }
    const url = URL.createObjectURL(file);
    releaseImage(customImage);
    setCustomImage(url);
    selectCustom(url, note);
  };

  const clearCustom = () => {
    releaseImage(customImage);
    setCustomImage(null);
    if (fileRef.current) fileRef.current.value = "";
    // Don't leave a removed upload selected in the order.
    if (selected?.type === "custom") onSelect(null);
  };

  const saveNote = () => {
    if (!customImage && !note.trim()) {
      toast.error("Upload a design or describe what you'd like first.");
      return;
    }
    selectCustom(customImage, note);
    toast.success(customImage ? "Notes added to your custom design." : "Custom design request saved.");
  };

  return (
    <section id="design-studio" className="py-24">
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
            Pick from our curated collection, upload your own masterpiece or use our AI search engine for suggested designs based on your preferences.
          </p>
        </motion.div>

        {/* Preset designs grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 mb-12">
          {designFamilies.map((family, i) => {
            const isSelected = selected?.name.startsWith(family.name);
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
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-foreground/70 flex items-center justify-center hover:bg-foreground/90 transition-colors"
              >
                <X className="w-4 h-4 text-background" />
              </button>
              <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-foreground/60 to-transparent">
                <p className="font-display font-semibold text-primary-foreground">Your Custom Design</p>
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
