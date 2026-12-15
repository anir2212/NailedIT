import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { ShoppingBag, Plus, Check, Zap, ImageOff, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { UV_CURING_SET, formatSGD } from "@/data/pricing";
import { currentConfig, useConfigurator } from "@/store/configurator";
import { useCart } from "@/store/cart";
import { capitalize, missingSizes, setPrice } from "@/lib/order";
import { estimateDelivery, formatDeliveryRange, formatShortDate } from "@/lib/delivery";

const OrderSummary = () => {
  const configurator = useConfigurator();
  const config = currentConfig(configurator);
  const { startNewSet } = configurator;
  const addItem = useCart((s) => s.addItem);
  const uvAdded = useCart((s) => s.addons.uvCuringSet);
  const setAddon = useCart((s) => s.setAddon);
  const navigate = useNavigate();

  if (!config) return null;
  const { design } = config;

  const missing = missingSizes(config.sizes);
  const canAdd = missing.length === 0;
  const price = setPrice(design);
  const delivery = estimateDelivery();

  const addToBag = (goToBag: boolean) => {
    addItem(config);
    startNewSet();
    if (goToBag) {
      navigate("/cart");
    } else {
      toast.success("Added to your bag. Pick another design for your next set.");
      document.getElementById("design-studio")?.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <section className="py-24" aria-labelledby="order-heading">
      <div className="container mx-auto px-6">
        <motion.div
          className="text-center mb-16"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">Step 4</p>
          <h2 id="order-heading" className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Your Set
          </h2>
        </motion.div>

        <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
          <motion.div
            className="glass-card rounded-3xl p-8"
            initial={{ opacity: 0, x: -20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            <p className="text-xs font-body font-semibold tracking-widest uppercase text-muted-foreground mb-5">
              Set summary
            </p>

            <div className="flex gap-4 mb-4 items-center">
              <div className="w-20 h-20 rounded-2xl overflow-hidden flex-shrink-0 bg-muted flex items-center justify-center">
                {design.image ? (
                  <img src={design.image} alt={design.name} className="w-full h-full object-cover" />
                ) : (
                  <ImageOff className="w-6 h-6 text-muted-foreground" aria-label="No image uploaded" />
                )}
              </div>
              <div className="flex-1">
                <h3 className="font-display text-lg font-bold text-foreground leading-tight">{design.name}</h3>
                <p className="text-xs text-muted-foreground font-body mt-1">
                  {capitalize(config.shape)} · {capitalize(config.length)} · {capitalize(config.finish)}
                </p>
                {design.note && (
                  <p className="text-xs text-muted-foreground font-body mt-1 line-clamp-2">Note: {design.note}</p>
                )}
              </div>
              <p className="font-body font-semibold text-foreground">{formatSGD(price)}</p>
            </div>

            {config.spares.length > 0 && (
              <p className="text-xs font-body text-muted-foreground border-t border-border/40 pt-3">
                Includes {config.spares.length} free spare nail{config.spares.length === 1 ? "" : "s"} for fingers
                close to a size boundary.
              </p>
            )}

            <div className="flex items-start gap-3 border-t border-border/40 pt-4 mt-3 text-sm font-body">
              <CalendarDays className="w-4 h-4 text-primary mt-0.5 shrink-0" />
              <p>
                Order by <strong>{formatShortDate(delivery.cutoff)}, 11:59pm</strong> for this week's batch. Arrives{" "}
                <strong>{formatDeliveryRange(delivery)}</strong>.
              </p>
            </div>

            {!canAdd && (
              <p className="text-xs text-destructive font-body mt-4" role="alert">
                Choose a size for: {missing.join(", ")}
              </p>
            )}

            <button
              onClick={() => addToBag(true)}
              disabled={!canAdd}
              className="w-full disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 gradient-coral text-primary-foreground font-body font-semibold py-4 rounded-full text-lg flex items-center justify-center gap-3 shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all duration-300 mt-4"
            >
              <ShoppingBag className="w-5 h-5" />
              Add to bag &amp; check out
            </button>
            <button
              onClick={() => addToBag(false)}
              disabled={!canAdd}
              className="w-full mt-3 font-body font-semibold py-3 rounded-full border-2 border-primary/40 hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Add to bag &amp; design another set
            </button>
          </motion.div>

          <motion.div
            className="glass-card rounded-3xl p-8 flex flex-col items-center text-center"
            initial={{ opacity: 0, x: 20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            <span className="text-xs font-body font-semibold tracking-widest uppercase text-primary bg-primary/10 px-3 py-1 rounded-full mb-5">
              Recommended Add-on
            </span>
            <div className="w-36 h-36 rounded-2xl overflow-hidden mb-5 shadow-md">
              <img src={UV_CURING_SET.image} alt={UV_CURING_SET.name} className="w-full h-full object-cover" />
            </div>
            <div className="flex items-center gap-2 mb-2">
              <Zap className="w-4 h-4 text-primary" />
              <h3 className="font-display text-xl font-bold text-foreground">{UV_CURING_SET.name}</h3>
            </div>
            <p className="text-sm text-muted-foreground font-body mb-2 leading-relaxed">{UV_CURING_SET.description}</p>
            <p className="font-display font-bold text-foreground text-lg mb-6">{formatSGD(UV_CURING_SET.price)}</p>
            <button
              onClick={() => setAddon("uvCuringSet", !uvAdded)}
              aria-pressed={uvAdded}
              className={`w-full font-body font-semibold py-3.5 rounded-full text-base flex items-center justify-center gap-2 transition-all duration-300 shadow-md hover:shadow-lg hover:scale-[1.02] ${
                uvAdded ? "bg-green-500/20 text-green-600 border border-green-400/40" : "gradient-coral text-primary-foreground"
              }`}
            >
              {uvAdded ? (
                <>
                  <Check className="w-4 h-4" /> Added to bag (tap to remove)
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" /> Add UV Curing Set
                </>
              )}
            </button>
            <p className="text-xs text-muted-foreground font-body mt-3">One per order, shared by all sets.</p>
          </motion.div>
        </div>
      </div>
    </section>
  );
};

export default OrderSummary;
