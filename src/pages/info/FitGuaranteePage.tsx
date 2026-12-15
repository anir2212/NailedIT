import { Link } from "react-router-dom";
import PageShell from "@/components/layout/PageShell";

const FitGuaranteePage = () => (
  <PageShell eyebrow="Our promise" title="Fit Guarantee" width="narrow">
    <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6 font-body leading-relaxed">
      <p className="text-lg">
        Every set is made to your measurements. If a nail doesn't fit, we'll remake it free.
      </p>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">How it works</h2>
        <ol className="list-decimal pl-5 space-y-2">
          <li>Measure with our <Link to="/size" className="text-primary underline">photo sizer</Link> or the size chart.</li>
          <li>For any nail that's a tight fit, we add the next size up as a free spare.</li>
          <li>Before shipping, we send you a proof photo of your finished set to approve.</li>
          <li>
            If a nail still doesn't fit, message us within 14 days of delivery with a photo of the nail on your finger.
            We'll make and send replacement nails in our next weekly batch, free.
          </li>
        </ol>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">What's covered</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Nails that are too narrow or too wide for the sizes you gave us.</li>
          <li>Nails that differ from the proof photo you approved.</li>
          <li>Nails damaged in delivery.</li>
        </ul>
        <p className="text-sm text-muted-foreground">
          Because each set is handmade for you and press-ons are worn on the skin, we can't take back worn sets. A
          replacement is limited to the affected nails, once per order.
        </p>
      </section>
    </div>
  </PageShell>
);

export default FitGuaranteePage;
