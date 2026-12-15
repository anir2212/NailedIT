import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Check, Heart } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getDesignFamily, DesignVariant } from "@/data/designVariants";
import { useConfigurator } from "@/store/configurator";
import { useAccount } from "@/store/account";

const DesignDetail = () => {
  const onSelectDesign = useConfigurator((s) => s.setDesign);
  const saveDesign = useAccount((s) => s.saveDesign);
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const family = getDesignFamily(slug || "");
  const [selectedVariant, setSelectedVariant] = useState<DesignVariant | null>(null);

  if (!family) {
    return (
      <div className="min-h-screen gradient-hero flex items-center justify-center">
        <p className="text-muted-foreground font-body">Design not found.</p>
      </div>
    );
  }

  const handleSelect = (variant: DesignVariant) => {
    setSelectedVariant(variant);
  };

  const handleConfirm = () => {
    if (!selectedVariant) return;
    onSelectDesign({
      type: "preset",
      name: selectedVariant.name,
      image: selectedVariant.image,
      familySlug: family.slug,
    });
    // Navigate to home with state to scroll to nail selector
    navigate("/", { state: { scrollToNails: true } });
  };

  return (
    <main className="min-h-screen gradient-hero">
      {/* Header */}
      <div className="relative h-64 md:h-80 overflow-hidden">
        <img
          src={family.heroImage}
          alt={family.name}
          className="w-full h-full object-cover"
          width={1920}
          height={800}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        <div className="absolute top-6 left-6 z-10">
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 glass-card px-4 py-2 rounded-full text-foreground font-body text-sm hover:bg-card/80 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
        </div>
        <div className="absolute bottom-8 left-0 right-0 z-10 container mx-auto px-6">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
            <h1 className="text-4xl md:text-5xl font-display font-bold text-foreground">
              {family.name}
            </h1>
            <p className="text-muted-foreground font-body text-lg mt-2 max-w-lg">
              {family.description}
            </p>
          </motion.div>
        </div>
      </div>

      {/* Variants grid */}
      <section className="container mx-auto px-6 py-16">
        <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-8">
          Choose Your Style
        </p>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
          {family.variants.map((variant, i) => {
            const isSelected = selectedVariant?.colorLabel === variant.colorLabel;
            return (
              <motion.button
                key={variant.colorLabel}
                className={`relative group rounded-2xl overflow-hidden border-2 transition-all duration-300 text-left ${
                  isSelected
                    ? "border-primary shadow-lg scale-[1.02]"
                    : "border-transparent hover:border-primary/30"
                }`}
                onClick={() => handleSelect(variant)}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.08 }}
              >
                <div className="aspect-square overflow-hidden">
                  <img
                    src={variant.image}
                    alt={variant.name}
                    className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                    loading="lazy"
                    width={512}
                    height={512}
                  />
                </div>
                <div className="absolute inset-0 bg-gradient-to-t from-foreground/60 via-transparent to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-4">
                  <p className="font-display font-semibold text-primary-foreground text-lg">
                    {variant.colorLabel}
                  </p>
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

        {/* Confirm button */}
        <AnimatePresence>
          {selectedVariant && (
            <motion.div
              className="mt-12 text-center"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
            >
              <button
                onClick={() => {
                  saveDesign({
                    kind: "catalog",
                    name: selectedVariant.name,
                    image: selectedVariant.image,
                    familySlug: family.slug,
                  });
                  toast.success("Saved to My Designs.");
                }}
                className="inline-flex items-center gap-2 border-2 border-primary/40 font-body font-semibold px-8 py-4 rounded-full text-lg mr-3 mb-3 hover:bg-primary/5 transition-colors"
              >
                <Heart className="w-5 h-5 text-primary" />
                Save
              </button>
              <button
                onClick={handleConfirm}
                className="gradient-coral text-primary-foreground font-body font-semibold px-10 py-4 rounded-full text-lg shadow-lg hover:shadow-xl transition-all duration-300 hover:scale-105"
              >
                Select {selectedVariant.colorLabel}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </main>
  );
};

export default DesignDetail;
