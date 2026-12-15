import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import HeroSection from "@/components/HeroSection";
import DesignStudio from "@/components/DesignStudio";
import NailSelector from "@/components/NailSelector";
import SizePicker from "@/components/configurator/SizePicker";
import OrderSummary from "@/components/OrderSummary";
import HowItWorksDialog from "@/components/HowItWorksDialog";

const Index = () => {
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const studioRef = useRef<HTMLDivElement>(null);
  const nailRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  // Scroll to the right step when arriving from another page.
  useEffect(() => {
    const target = location.state?.scrollToNails
      ? nailRef.current
      : location.hash
        ? document.getElementById(location.hash.slice(1))
        : null;
    if (target) {
      const t = setTimeout(() => target.scrollIntoView({ behavior: "smooth" }), 100);
      return () => clearTimeout(t);
    }
  }, [location.state, location.hash]);

  return (
    <main className="min-h-screen gradient-hero">
      <HeroSection
        onGetStarted={() => studioRef.current?.scrollIntoView({ behavior: "smooth" })}
        onHowItWorks={() => setHowItWorksOpen(true)}
      />
      <HowItWorksDialog open={howItWorksOpen} onOpenChange={setHowItWorksOpen} />
      <div ref={studioRef}>
        <DesignStudio />
      </div>
      <div ref={nailRef}>
        <NailSelector />
      </div>
      <SizePicker />
      <OrderSummary />
    </main>
  );
};

export default Index;
