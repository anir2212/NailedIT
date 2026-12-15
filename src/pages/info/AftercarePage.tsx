import PageShell from "@/components/layout/PageShell";

const steps = [
  {
    title: "1. Prep",
    body: "Wash and dry your hands. Push back cuticles, lightly buff the nail surface, and wipe each nail with the alcohol pad so there's no oil.",
  },
  {
    title: "2. Match",
    body: "Lay out your nails by finger using the size labels. Spares are marked; try both and keep the one that covers your nail edge to edge without touching the skin.",
  },
  {
    title: "3. Apply",
    body: "Adhesive tabs: peel and press onto your nail, then press the press-on on for 20 seconds (good for 1–3 days, reusable). Glue: a thin layer on both, press from cuticle to tip for 30 seconds (lasts 1–2 weeks). With the UV Curing Set, cure each nail for 60 seconds for the longest wear.",
  },
  {
    title: "4. Wear",
    body: "Avoid soaking your hands in hot water for the first 2 hours. Wear gloves for dishes and cleaning. Use your fingertips, not your nails, to open cans.",
  },
  {
    title: "5. Remove gently",
    body: "Never pull or pry. Soak your fingertips in warm soapy water (or acetone for glue and gel) for 10–15 minutes, then ease each nail off from the side with a cuticle stick. Moisturise afterwards.",
  },
  {
    title: "6. Reuse",
    body: "Remove leftover glue or tab residue, buff the underside, and store your nails in their case. A well-kept set can be worn several times.",
  },
];

const AftercarePage = () => (
  <PageShell eyebrow="Guide" title="Application & aftercare" intro="Healthy nails first: how to apply, wear and remove your set." width="narrow">
    <div className="space-y-4">
      {steps.map((s) => (
        <section key={s.title} className="glass-card rounded-3xl p-6">
          <h2 className="font-display text-xl font-bold mb-2">{s.title}</h2>
          <p className="font-body leading-relaxed">{s.body}</p>
        </section>
      ))}
    </div>
  </PageShell>
);

export default AftercarePage;
