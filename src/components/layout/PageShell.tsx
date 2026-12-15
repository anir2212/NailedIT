import type { ReactNode } from "react";

interface PageShellProps {
  eyebrow?: string;
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  /** Max width of the content column. */
  width?: "narrow" | "default" | "wide";
}

const widths = { narrow: "max-w-2xl", default: "max-w-4xl", wide: "max-w-6xl" };

const PageShell = ({ eyebrow, title, intro, children, width = "default" }: PageShellProps) => (
  <main className="min-h-[calc(100vh-4rem)] gradient-hero">
    <div className={`container mx-auto px-6 py-12 md:py-16 ${widths[width]}`}>
      <header className="mb-10">
        {eyebrow && (
          <p className="text-sm font-body font-semibold tracking-[0.3em] uppercase text-primary mb-3">{eyebrow}</p>
        )}
        <h1 className="text-4xl md:text-5xl font-display font-bold text-foreground">{title}</h1>
        {intro && <div className="text-muted-foreground font-body text-lg mt-3 max-w-2xl">{intro}</div>}
      </header>
      {children}
    </div>
  </main>
);

export default PageShell;
