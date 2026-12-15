import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Camera, UserCheck } from "lucide-react";
import sizeChart from "@/assets/sizechart-nails.jpg";
import { Switch } from "@/components/ui/switch";
import { useConfigurator } from "@/store/configurator";
import { useAccount } from "@/store/account";
import { FINGERS, NAIL_SIZES, type Hand } from "@/types/nails";
import { cn } from "@/lib/utils";

const HandRow = ({ hand }: { hand: Hand }) => {
  const sizes = useConfigurator((s) => s.sizes[hand]);
  const spares = useConfigurator((s) => s.spares);
  const setSize = useConfigurator((s) => s.setSize);

  return (
    <div className="space-y-5">
      {FINGERS.map((finger) => {
        const spare = spares.find((sp) => sp.hand === hand && sp.finger === finger);
        return (
          <div key={finger}>
            <p className="text-center font-medium mb-2 text-foreground">
              {finger}
              {spare && (
                <span className="ml-2 text-xs font-normal text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                  + spare size {spare.size}
                </span>
              )}
            </p>
            <div
              className="flex flex-nowrap justify-start sm:justify-center gap-2 overflow-x-auto pb-1"
              role="radiogroup"
              aria-label={`${hand} ${finger} size`}
            >
              {NAIL_SIZES.map((size) => {
                const active = sizes[finger] === size;
                return (
                  <button
                    key={size}
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSize(hand, finger, size)}
                    className={cn(
                      "w-11 h-11 shrink-0 rounded-full font-body font-semibold text-sm border-2 transition-all duration-200",
                      active
                        ? "gradient-coral text-primary-foreground border-transparent shadow-md"
                        : "border-border text-foreground hover:border-primary/30 bg-card",
                    )}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const SizePicker = () => {
  const sameBothHands = useConfigurator((s) => s.sameBothHands);
  const setSameBothHands = useConfigurator((s) => s.setSameBothHands);
  const applySizingProfile = useConfigurator((s) => s.applySizingProfile);
  const sizingProfile = useAccount((s) => s.sizingProfile);

  return (
    <section id="your-sizes" className="py-24 scroll-mt-16" aria-labelledby="size-heading">
      <div className="container mx-auto px-6">
        <motion.div
          className="text-center mb-12"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">Step 3</p>
          <h2 id="size-heading" className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Your Sizes
          </h2>
          <p className="text-muted-foreground font-body text-lg max-w-xl mx-auto">
            Every nail is made to your size. Measure with a photo and a bank card, or pick from the chart.
          </p>
        </motion.div>

        <div className="max-w-3xl mx-auto space-y-10">
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              to="/size"
              className="inline-flex items-center justify-center gap-2 gradient-coral text-primary-foreground font-body font-semibold px-6 py-3 rounded-full shadow-md hover:shadow-lg transition-all"
            >
              <Camera className="w-4 h-4" />
              Measure with a photo
            </Link>
            {sizingProfile && (
              <button
                onClick={() => applySizingProfile(sizingProfile)}
                className="inline-flex items-center justify-center gap-2 border-2 border-primary/40 font-body font-semibold px-6 py-3 rounded-full hover:bg-primary/5 transition-colors"
              >
                <UserCheck className="w-4 h-4 text-primary" />
                Use my saved sizes
              </button>
            )}
          </div>

          <div className="flex justify-center">
            <img
              src={sizeChart}
              alt="Nail size chart showing the width in millimetres of sizes 0 to 11"
              className="w-80 rounded-lg shadow-md object-contain"
              loading="lazy"
            />
          </div>

          <label className="flex items-center justify-center gap-3 font-body text-sm">
            <Switch checked={sameBothHands} onCheckedChange={setSameBothHands} />
            Same sizes on both hands
          </label>

          {sameBothHands ? (
            <HandRow hand="right" />
          ) : (
            <div className="grid md:grid-cols-2 gap-10">
              {(["left", "right"] as const).map((hand) => (
                <div key={hand}>
                  <h3 className="font-display text-xl font-semibold text-center mb-4 capitalize">{hand} hand</h3>
                  <HandRow hand={hand} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default SizePicker;
