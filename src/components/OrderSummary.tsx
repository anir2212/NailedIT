import { useState } from "react";
import { motion } from "framer-motion";
import { ShoppingBag, Plus, Check, Zap, ImageOff } from "lucide-react";
import type { DesignChoice } from "./DesignStudio";
import type { NailOptions } from "./NailSelector";
import uvCuring from "@/assets/uvcuring.jpg";
import { PRICES, formatSGD } from "@/data/pricing";


interface OrderSummaryProps {
  design: DesignChoice | null;
  nailOptions: NailOptions;
  onCheckout: () => void;
}

const UV_CURING_SET = {
  name: "UV Curing Set",
  description: "Professional-grade UV lamp + nail buffer + acrylate solution for a salon-finish that lasts weeks.",
  image: uvCuring,
  price: PRICES.uvCuringSet,
};

const OrderSummary = ({ design, nailOptions, onCheckout }: OrderSummaryProps) => {
  const [uvAdded, setUvAdded] = useState(false);

  if (!design) return null;

  const shapeLabel = nailOptions.shape.charAt(0).toUpperCase() + nailOptions.shape.slice(1);
  const missingSizes = Object.entries(nailOptions.sizes ?? {})
    .filter(([, size]) => !size)
    .map(([finger]) => finger);
  const canCheckout = missingSizes.length === 0;
  const setPrice = design.type === "custom" ? PRICES.custom : PRICES.preset;
  const total = setPrice + (uvAdded ? UV_CURING_SET.price : 0);

  return (
    <section className="py-24">
      <div className="container mx-auto px-6">
        <motion.div
          className="text-center mb-16"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">
            Step 3
          </p>
          <h2 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Your Order
          </h2>
        </motion.div>

        {/* Two-column layout */}
        <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 items-start">

          {/* LEFT — Order Summary Card */}
          <motion.div
            className="glass-card rounded-3xl p-8"
            initial={{ opacity: 0, x: -20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            <p className="text-xs font-body font-semibold tracking-widest uppercase text-muted-foreground mb-5">
              Order Summary
            </p>

            {/* Design item */}
            <div className="flex gap-4 mb-4 items-center">
              <div className="w-20 h-20 rounded-2xl overflow-hidden flex-shrink-0 bg-muted flex items-center justify-center">
                {design.image ? (
                  <img
                    src={design.image}
                    alt={design.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageOff className="w-6 h-6 text-muted-foreground" aria-label="No image uploaded" />
                )}
              </div>
              <div className="flex-1">
                <h3 className="font-display text-lg font-bold text-foreground leading-tight">
                  {design.name}
                </h3>
                <p className="text-xs text-muted-foreground font-body mt-1">{shapeLabel} shape</p>
                {design.note && (
                  <p className="text-xs text-muted-foreground font-body mt-1 line-clamp-2">
                    Note: {design.note}
                  </p>
                )}
              </div>
              <p className="font-body font-semibold text-foreground">{formatSGD(setPrice)}</p>
            </div>

            {/* UV Add-on row — only shown when added */}
            {uvAdded && (
              <motion.div
                className="flex gap-4 mb-4 items-center border-t border-border/40 pt-4"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                transition={{ duration: 0.3 }}
              >
                <div className="w-20 h-20 rounded-2xl overflow-hidden flex-shrink-0">
                  <img
                    src={UV_CURING_SET.image}
                    alt={UV_CURING_SET.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Zap className="w-3.5 h-3.5 text-primary" />
                    <h3 className="font-display text-lg font-bold text-foreground leading-tight">
                      {UV_CURING_SET.name}
                    </h3>
                  </div>
                </div>
                <p className="font-body font-semibold text-foreground">{formatSGD(UV_CURING_SET.price)}</p>
              </motion.div>
            )}

            <div className="flex justify-between items-center border-t border-border/40 pt-4 font-display text-lg font-bold text-foreground">
              <span>Total</span>
              <span>{formatSGD(total)}</span>
            </div>

            {!canCheckout && (
              <p className="text-xs text-destructive font-body mt-3" role="alert">
                Choose a size for: {missingSizes.join(", ")}
              </p>
            )}

            <button
              onClick={onCheckout}
              disabled={!canCheckout}
              className="w-full disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 gradient-coral text-primary-foreground font-body font-semibold py-4 rounded-full text-lg flex items-center justify-center gap-3 shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all duration-300 mt-4"
            >
              <ShoppingBag className="w-5 h-5" />
              Place Order
            </button>

            <p className="text-center text-xs text-muted-foreground font-body mt-4">
              Handmade to order · ships in about 2 weeks
            </p>
          </motion.div>

          {/* RIGHT — UV Curing Set Add-on Card */}
          <motion.div
            className="glass-card rounded-3xl p-8 flex flex-col items-center text-center"
            initial={{ opacity: 0, x: 20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            {/* Badge */}
            <span className="text-xs font-body font-semibold tracking-widest uppercase text-primary bg-primary/10 px-3 py-1 rounded-full mb-5">
              Recommended Add-on
            </span>

            {/* Image */}
            <div className="w-36 h-36 rounded-2xl overflow-hidden mb-5 shadow-md">
              <img
                src={UV_CURING_SET.image}
                alt={UV_CURING_SET.name}
                className="w-full h-full object-cover"
              />
            </div>

            {/* Info */}
            <div className="flex items-center gap-2 mb-2">
              <Zap className="w-4 h-4 text-primary" />
              <h3 className="font-display text-xl font-bold text-foreground">
                {UV_CURING_SET.name}
              </h3>
            </div>
            <p className="text-sm text-muted-foreground font-body mb-2 leading-relaxed">
              {UV_CURING_SET.description}
            </p>
            <p className="font-display font-bold text-foreground text-lg mb-6">
              {formatSGD(UV_CURING_SET.price)}
            </p>

            {/* Add button */}
            <button
              onClick={() => setUvAdded((prev) => !prev)}
              className={`w-full font-body font-semibold py-3.5 rounded-full text-base flex items-center justify-center gap-2 transition-all duration-300 shadow-md hover:shadow-lg hover:scale-[1.02] ${
                uvAdded
                  ? "bg-green-500/20 text-green-600 border border-green-400/40"
                  : "gradient-coral text-primary-foreground"
              }`}
            >
              {uvAdded ? (
                <>
                  <Check className="w-4 h-4" />
                  Added to Order
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Add UV Curing Set
                </>
              )}
            </button>

            {uvAdded && (
              <motion.p
                className="text-xs text-muted-foreground font-body mt-3"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
              >
                Tap again to remove
              </motion.p>
            )}
          </motion.div>

        </div>
      </div>
    </section>
  );
};

export default OrderSummary;