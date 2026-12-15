import { motion, AnimatePresence } from "framer-motion";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Paintbrush, MousePointerClick, CreditCard, Package } from "lucide-react";

interface HowItWorksDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const steps = [
  {
    icon: Paintbrush,
    title: "Design Your Nails",
    description:
      "Choose from our curated preset designs or upload your own custom artwork for a truly unique set.",
  },
  {
    icon: MousePointerClick,
    title: "Pick Shape & Size",
    description:
      "Pick your shape and length, then size all ten nails from our chart or measure them with a photo and a bank card.",
  },
  {
    icon: CreditCard,
    title: "Place Your Order",
    description:
      "Review your selections, confirm your order, and pay securely — all in just a few taps.",
  },
  {
    icon: Package,
    title: "Delivery to your doorstep",
    description:
      "Each set is handmade in our weekly batch. You approve a proof photo before it ships, and it arrives in about two weeks, ready to wear.",
  },
];

const HowItWorksDialog = ({ open, onOpenChange }: HowItWorksDialogProps) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg border-none bg-card/95 backdrop-blur-xl shadow-2xl rounded-3xl p-0 overflow-hidden">
        {/* Decorative top accent */}
        <div className="h-1.5 w-full gradient-coral" />

        <div className="px-8 pt-6 pb-8">
          <DialogHeader className="text-center mb-8">
            <DialogTitle className="text-3xl font-display font-bold text-foreground">
              How It <span className="italic text-primary">Works</span>
            </DialogTitle>
            <DialogDescription className="text-muted-foreground font-body text-base mt-2">
              Four simple steps to your dream nails
            </DialogDescription>
          </DialogHeader>

          <AnimatePresence>
            <div className="space-y-6">
              {steps.map((step, index) => (
                <motion.div
                  key={step.title}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: index * 0.12, duration: 0.4 }}
                  className="flex items-start gap-4"
                >
                  <div className="relative flex-shrink-0">
                    <div className="w-12 h-12 rounded-2xl gradient-coral flex items-center justify-center shadow-md">
                      <step.icon className="w-5 h-5 text-primary-foreground" />
                    </div>
                    {index < steps.length - 1 && (
                      <div className="absolute left-1/2 top-full w-px h-6 -translate-x-1/2 bg-border" />
                    )}
                  </div>
                  <div className="pt-1">
                    <p className="font-display font-semibold text-foreground text-lg leading-tight">
                      {step.title}
                    </p>
                    <p className="text-muted-foreground font-body text-sm mt-1 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                </motion.div>
              ))}
            </div>
          </AnimatePresence>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default HowItWorksDialog;
