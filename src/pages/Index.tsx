import { useState, useRef, useEffect } from "react";
import { useLocation } from "react-router-dom";
import HeroSection from "@/components/HeroSection";
import DesignStudio, { DesignChoice } from "@/components/DesignStudio";
import NailSelector, { NailOptions } from "@/components/NailSelector";

const initialNailOptions = (): NailOptions => ({
  shape: "almond",
  sizes: { Thumb: "", Index: "", Middle: "", Ring: "", Pinky: "" },
});
import OrderSummary from "@/components/OrderSummary";
import CheckoutSuccess from "@/components/CheckoutSuccess";
import HowItWorksDialog from "@/components/HowItWorksDialog";

interface IndexProps {
  selectedDesign: DesignChoice | null;
  setSelectedDesign: (design: DesignChoice | null) => void;
}

const Index = ({ selectedDesign, setSelectedDesign }: IndexProps) => {
  const [nailOptions, setNailOptions] = useState<NailOptions>(initialNailOptions);
  const [checkedOut, setCheckedOut] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const studioRef = useRef<HTMLDivElement>(null);
  const nailRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  // Scroll to nail selector when returning from design detail
  useEffect(() => {
    if (location.state?.scrollToNails && nailRef.current) {
      setTimeout(() => {
        nailRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    }
  }, [location.state]);

  const scrollToStudio = () => {
    studioRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleReset = () => {
    setSelectedDesign(null);
    setNailOptions(initialNailOptions());
    setCheckedOut(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (checkedOut) {
    return <CheckoutSuccess onReset={handleReset} />;
  }

  return (
    <main className="min-h-screen gradient-hero">
      <HeroSection onGetStarted={scrollToStudio} onHowItWorks={() => setHowItWorksOpen(true)} />
      <HowItWorksDialog open={howItWorksOpen} onOpenChange={setHowItWorksOpen} />
      <div ref={studioRef}>
        <DesignStudio selected={selectedDesign} onSelect={setSelectedDesign} />
      </div>
      <div ref={nailRef}>
        <NailSelector options={nailOptions} onChange={setNailOptions} />
      </div>
      <OrderSummary
        design={selectedDesign}
        nailOptions={nailOptions}
        onCheckout={() => setCheckedOut(true)}
      />
    </main>
  );
};

export default Index;
