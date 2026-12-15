import { motion } from "framer-motion";
import heroImage from "@/assets/hero-nails.jpg";

interface HeroSectionProps {
  onGetStarted: () => void;
  onHowItWorks: () => void;
}

const HeroSection = ({ onGetStarted, onHowItWorks }: HeroSectionProps) => {
  return (
    <section className="relative min-h-screen gradient-hero overflow-hidden flex items-center">
      {/* Decorative elements */}
      <div className="absolute top-20 right-10 w-72 h-72 rounded-full bg-champagne/30 blur-3xl" />
      <div className="absolute bottom-20 left-10 w-96 h-96 rounded-full bg-blush/40 blur-3xl" />

      <div className="container mx-auto px-6 py-20 relative z-10">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          <motion.div
            initial={{ opacity: 0, x: -40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, ease: "easeOut" }}
          >
            <motion.p
              className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-4"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
            >
              Custom Press-On Nails
            </motion.p>
            <h1 className="text-5xl md:text-7xl font-display font-bold text-foreground leading-[1.1] mb-6">
              NAILed{" "}
              <span className="italic text-primary">IT</span>
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground font-body font-light max-w-md mb-8 leading-relaxed">
              Design your dream nails, try them on with your camera, and get a handmade set sized to your fingers. It's nail art, reinvented.
            </p>
            <div className="flex gap-4">
              <button
                onClick={onGetStarted}
                className="gradient-coral text-primary-foreground font-body font-semibold px-8 py-4 rounded-full text-lg shadow-lg hover:shadow-xl transition-all duration-300 hover:scale-105"
              >
                Start Designing
              </button>
              <button onClick={onHowItWorks} className="border-2 border-foreground/20 text-foreground font-body font-medium px-8 py-4 rounded-full text-lg hover:bg-foreground/5 transition-all duration-300">
                How It Works
              </button>
            </div>
          </motion.div>

          <motion.div
            className="relative"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.3 }}
          >
            <div className="relative rounded-3xl overflow-hidden shadow-2xl">
              <img
                src={heroImage}
                alt="Beautiful press-on nail collection on pink velvet"
                className="w-full h-auto object-cover"
                width={1920}
                height={1080}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-foreground/10 to-transparent" />
            </div>
            {/* Floating badge */}
            <motion.div
              className="absolute -bottom-4 -left-4 glass-card rounded-2xl px-6 py-4"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.8 }}
            >
              <p className="text-sm font-body text-muted-foreground">Handmade &amp; sized for</p>
              <p className="text-2xl font-display font-bold text-primary">all 10 nails</p>
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
};

export default HeroSection;
