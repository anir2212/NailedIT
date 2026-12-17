import { Link } from "react-router-dom";
import PageShell from "@/components/layout/PageShell";

// Draft PDPA notice. Have it reviewed before launch (see docs/IMPLEMENTATION_PLAN.md).

const PrivacyPage = () => (
  <PageShell eyebrow="PDPA" title="Privacy notice" intro="Draft – last updated 18 December 2026." width="narrow">
    <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6 font-body leading-relaxed">
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">What we collect and why</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Name, email, mobile and address</strong>: to make, deliver and support your order.</li>
          <li><strong>Nail sizes and measurements</strong>: to make nails that fit and let you reorder.</li>
          <li><strong>Designs you upload</strong>: so our nail artist can recreate them.</li>
          <li><strong>Anonymous usage events</strong> (pages viewed, steps completed): to improve the site. No photos or addresses are included.</li>
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">Camera and photos</h2>
        <p>
          The try-on and photo sizer process your camera and photos <strong>on your device</strong>. Camera frames and
          hand photos used there are never uploaded or stored by us. Only the resulting sizes are saved, and only if you choose to.
          Try-on snapshots are saved on your device when you tap Save.
        </p>
        <p>
          The exception is our "Wear a design" prototype (<Link to="/lab/try-on" className="text-primary underline">/lab/try-on</Link>).
          Hand photos and design photos you use there, and any Pinterest link you paste, are <strong>sent to our nail
          finder server</strong>, hosted by Modal. Our code does not save the photos or links, but Modal may keep them
          for up to 7 days before deleting them.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">Who we share it with</h2>
        <p>
          Our partner nail studio in Vietnam receives your design, nail sizes and order number to make your set. It does
          not receive your name, contact details or address. Delivery partners receive your name, mobile and address.
          Payments are handled by Stripe; we never see your card details.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">Your choices</h2>
        <p>
          You can view and update your details on your <Link to="/account" className="text-primary underline">account page</Link>,
          withdraw marketing consent at any time, and delete your data with the "Delete my data" button. We keep order
          records only as long as needed for tax and accounting.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-2xl font-bold">Contact</h2>
        <p>Data Protection Officer: to be named before launch.</p>
      </section>
    </div>
  </PageShell>
);

export default PrivacyPage;
