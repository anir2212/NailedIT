import { motion } from "framer-motion";
import { Check } from "lucide-react";
import shapeOval from "@/assets/shape-oval.png";
import shapeRound from "@/assets/shape-round.png";
import shapeSquare from "@/assets/shape-square.png";
import shapeSquoval from "@/assets/shape-squoval.png";
import shapeAlmond from "@/assets/shape-almond.png";
import shapeStilettoImg from "@/assets/shape-stiletto.png";
import shapeCoffin from "@/assets/shape-coffin.png";
import shapeBallerina from "@/assets/shape-ballerina.png";
import shapeLipstick from "@/assets/shape-lipstick.png";
import shapeFlare from "@/assets/shape-flare.png";
import sizeChart from "@/assets/sizechart-nails.jpg";

const shapes = [
  { id: "oval", label: "Oval", image: shapeOval },
  { id: "round", label: "Round", image: shapeRound },
  { id: "square", label: "Square", image: shapeSquare },
  { id: "squoval", label: "Squoval", image: shapeSquoval },
  { id: "almond", label: "Almond", image: shapeAlmond },
  { id: "stiletto", label: "Stiletto", image: shapeStilettoImg },
  { id: "coffin", label: "Coffin", image: shapeCoffin },
  { id: "ballerina", label: "Ballerina", image: shapeBallerina },
  { id: "lipstick", label: "Lipstick", image: shapeLipstick },
  { id: "flare", label: "Flare", image: shapeFlare },
];

const sizes = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];

export interface NailOptions {
  shape: string;
  sizes: {
      Thumb: string;
      Index: string;
      Middle: string;
      Ring: string;
      Pinky: string;
    };
}

const fingers = [
  { key: "Thumb", label: "Thumb" },
  { key: "Index", label: "Index" },
  { key: "Middle", label: "Middle" },
  { key: "Ring", label: "Ring" },
  { key: "Pinky", label: "Pinky" },
];

interface NailSelectorProps {
  options: NailOptions;
  onChange: (opts: NailOptions) => void;
}

const NailSelector = ({ options, onChange }: NailSelectorProps) => {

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
            Step 2
          </p>
          <h2 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Shape & Size
          </h2>
          <p className="text-muted-foreground font-body text-lg">
            Find your perfect fit.
          </p>
        </motion.div>

        <div className="max-w-3xl mx-auto space-y-12">
          {/* Shape picker */}
          <div>
            <h3 className="font-display text-xl font-semibold text-foreground mb-6 text-center">
              Nail Shape
            </h3>
            <div className="grid grid-cols-5 gap-3 max-w-lg mx-auto">
              {shapes.map((shape) => {
                const active = options.shape === shape.id;
                return (
                  <motion.button
                    key={shape.id}
                    onClick={() => onChange({ ...options, shape: shape.id })}
                    className={`flex flex-col items-center gap-2 p-3 rounded-2xl border-2 min-w-[80px] transition-all duration-300 ${
                      active
                        ? "border-primary bg-primary/10 shadow-md"
                        : "border-border hover:border-primary/30 bg-card"
                    }`}
                    whileTap={{ scale: 0.95 }}
                  >
                    <img
                      src={shape.image}
                      alt={shape.label}
                      className="w-12 h-16 object-contain"
                      loading="lazy"
                      width={48}
                      height={64}
                    />
                    <span className="font-body text-xs font-medium text-foreground">
                      {shape.label}
                    </span>
                    {active && (
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="w-5 h-5 rounded-full gradient-coral flex items-center justify-center"
                      >
                        <Check className="w-3 h-3 text-primary-foreground" />
                      </motion.div>
                    )}
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Size picker */}
          <div className="space-y-6">
            <div className="flex justify-center">
              <img
                src={sizeChart}
                alt="Nail size chart showing measurements for each size"
                className="w-96 rounded-lg shadow-md object-contain"
                loading="lazy"
              />
            </div>
            {fingers.map((finger) => (
              <div key={finger.key}>
                <p className="text-center font-medium mb-3 text-foreground">
                  {finger.label}
                </p>

                <div className="flex flex-nowrap justify-center gap-3 overflow-x-auto">
                  {sizes.map((size) => {
                    const active = options.sizes?.[finger.key] === size;

                    return (
                      <motion.button
                        key={size}
                        onClick={() =>
                          onChange({
                            ...options,
                            sizes: {
                              ...options.sizes,
                              [finger.key]: size,
                            },
                          })
                        }
                        className={`w-14 h-14 rounded-full font-body font-semibold text-sm border-2 transition-all duration-300 ${
                          active
                            ? "gradient-coral text-primary-foreground border-transparent shadow-md"
                            : "border-border text-foreground hover:border-primary/30 bg-card"
                        }`}
                        whileTap={{ scale: 0.95 }}
                      >
                        {size}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};

export default NailSelector;
