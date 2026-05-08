import { motion } from "framer-motion";
import { ShoppingBag } from "lucide-react";
import type { DesignChoice } from "./DesignStudio";
import type { NailOptions } from "./NailSelector";

interface OrderSummaryProps {
  design: DesignChoice | null;
  nailOptions: NailOptions;
  onCheckout: () => void;
}

const OrderSummary = ({ design, nailOptions, onCheckout }: OrderSummaryProps) => {
  if (!design) return null;

  const shapeLabel = nailOptions.shape.charAt(0).toUpperCase() + nailOptions.shape.slice(1);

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

        <motion.div
          className="max-w-lg mx-auto glass-card rounded-3xl p-8"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <div className="flex gap-6 mb-8">
            <div className="w-28 h-28 rounded-2xl overflow-hidden flex-shrink-0">
              <img
                src={design.image}
                alt={design.name}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex-1">
              <h3 className="font-display text-xl font-bold text-foreground mb-1">
                {design.name}
              </h3>
              <p className="font-body text-muted-foreground text-sm">
                {shapeLabel} · Size {nailOptions.size}
              </p>
            </div>
          </div>

          <button
            onClick={onCheckout}
            className="w-full gradient-coral text-primary-foreground font-body font-semibold py-4 rounded-full text-lg flex items-center justify-center gap-3 shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all duration-300"
          >
            <ShoppingBag className="w-5 h-5" />
            Place Order
          </button>

          <p className="text-center text-xs text-muted-foreground font-body mt-4">
            Get your custom nails delivered to your doorstep in 3-5 business days!
          </p>
        </motion.div>
      </div>
    </section>
  );
};

export default OrderSummary;
