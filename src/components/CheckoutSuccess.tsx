import { motion } from "framer-motion";
import { PartyPopper, MapPin } from "lucide-react";

interface CheckoutSuccessProps {
  onReset: () => void;
}

const CheckoutSuccess = ({ onReset }: CheckoutSuccessProps) => {
  return (
    <section className="min-h-screen gradient-hero flex items-center justify-center">
      <motion.div
        className="text-center px-6 max-w-md"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.6 }}
      >
        <motion.div
          className="w-20 h-20 rounded-full gradient-coral flex items-center justify-center mx-auto mb-8"
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.3, type: "spring" }}
        >
          <PartyPopper className="w-10 h-10 text-primary-foreground" />
        </motion.div>

        <h1 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
          You <span className="italic text-primary">NAILed</span> IT!
        </h1>
        <p className="text-lg text-muted-foreground font-body mb-8 leading-relaxed">
          Your custom press-on nails are being prepared. Head to the nearest vending machine to pick them up!
        </p>

        <div className="glass-card rounded-2xl p-6 mb-8">
          <div className="flex items-center gap-3 justify-center text-foreground">
            <MapPin className="w-5 h-5 text-primary" />
            <span className="font-body font-medium">Order #NIT-{Math.floor(Math.random() * 9000 + 1000)}</span>
          </div>
          <p className="text-sm text-muted-foreground font-body mt-2">
            Estimated pickup: 3 minutes
          </p>
        </div>

        <button
          onClick={onReset}
          className="font-body font-semibold text-primary underline underline-offset-4 hover:text-primary/80 transition-colors"
        >
          Design another set
        </button>
      </motion.div>
    </section>
  );
};

export default CheckoutSuccess;
