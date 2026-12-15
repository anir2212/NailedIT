import { Link } from "react-router-dom";

const SiteFooter = () => (
  <footer className="print:hidden border-t border-border/50 bg-background/60">
    <div className="container mx-auto px-6 py-10 flex flex-col md:flex-row gap-6 md:items-center md:justify-between">
      <div>
        <p className="font-display text-xl font-bold">
          NAILed <span className="italic text-primary">IT</span>
        </p>
        <p className="text-sm text-muted-foreground font-body mt-1">Handmade press-on nails, sized to you. Singapore.</p>
      </div>
      <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-body" aria-label="Footer">
        <Link to="/fit-guarantee" className="hover:text-primary">Fit Guarantee</Link>
        <Link to="/aftercare" className="hover:text-primary">Application &amp; aftercare</Link>
        <Link to="/privacy" className="hover:text-primary">Privacy (PDPA)</Link>
        <Link to="/account/orders" className="hover:text-primary">Track an order</Link>
      </nav>
    </div>
  </footer>
);

export default SiteFooter;
