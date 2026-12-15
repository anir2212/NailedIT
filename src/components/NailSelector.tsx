import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Check, ScanFace } from "lucide-react";
import { useConfigurator } from "@/store/configurator";
import { finishes, lengths, shapes } from "@/data/nailOptions";
import { cn } from "@/lib/utils";

const optionClass = (active: boolean) =>
  cn(
    "rounded-2xl border-2 transition-all duration-300",
    active ? "border-primary bg-primary/10 shadow-md" : "border-border hover:border-primary/30 bg-card",
  );

const NailSelector = () => {
  const { shape, length, finish, setShape, setLength, setFinish } = useConfigurator();

  return (
    <section className="py-24" aria-labelledby="style-heading">
      <div className="container mx-auto px-6">
        <motion.div
          className="text-center mb-16"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">Step 2</p>
          <h2 id="style-heading" className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
            Shape, Length &amp; Finish
          </h2>
          <p className="text-muted-foreground font-body text-lg">See it on your own hand before you order.</p>
        </motion.div>

        <div className="max-w-3xl mx-auto space-y-12">
          <div>
            <h3 className="font-display text-xl font-semibold text-foreground mb-6 text-center">Nail shape</h3>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 max-w-lg mx-auto" role="radiogroup" aria-label="Nail shape">
              {shapes.map((s) => {
                const active = shape === s.id;
                return (
                  <motion.button
                    key={s.id}
                    role="radio"
                    aria-checked={active}
                    onClick={() => setShape(s.id)}
                    className={cn("flex flex-col items-center gap-2 p-3", optionClass(active))}
                    whileTap={{ scale: 0.95 }}
                  >
                    <img src={s.image} alt="" className="w-12 h-16 object-contain" loading="lazy" width={48} height={64} />
                    <span className="font-body text-xs font-medium text-foreground">{s.label}</span>
                    {active && (
                      <span className="w-5 h-5 rounded-full gradient-coral flex items-center justify-center">
                        <Check className="w-3 h-3 text-primary-foreground" />
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="font-display text-xl font-semibold text-foreground mb-6 text-center">Length</h3>
            <div className="grid grid-cols-3 gap-3 max-w-lg mx-auto" role="radiogroup" aria-label="Length">
              {lengths.map((l) => (
                <button
                  key={l.id}
                  role="radio"
                  aria-checked={length === l.id}
                  onClick={() => setLength(l.id)}
                  className={cn("p-4 text-center", optionClass(length === l.id))}
                >
                  <span className="block font-body font-semibold">{l.label}</span>
                  <span className="block text-xs text-muted-foreground mt-1">{l.hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <h3 className="font-display text-xl font-semibold text-foreground mb-6 text-center">Finish</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-lg mx-auto" role="radiogroup" aria-label="Finish">
              {finishes.map((f) => (
                <button
                  key={f.id}
                  role="radio"
                  aria-checked={finish === f.id}
                  onClick={() => setFinish(f.id)}
                  className={cn("p-3 flex flex-col items-center gap-2", optionClass(finish === f.id))}
                >
                  <span className="w-10 h-10 rounded-full border border-border/60" style={{ background: f.swatch }} />
                  <span className="font-body text-sm font-medium">{f.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="text-center">
            <Link
              to="/try-on"
              className="inline-flex items-center gap-2 border-2 border-primary/40 text-foreground font-body font-semibold px-8 py-3 rounded-full hover:bg-primary/5 transition-colors"
            >
              <ScanFace className="w-5 h-5 text-primary" />
              Try it on with your camera
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
};

export default NailSelector;
