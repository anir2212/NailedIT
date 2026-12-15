import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { Menu, ShoppingBag, User, X } from "lucide-react";
import { useCart } from "@/store/cart";
import { cn } from "@/lib/utils";

const links = [
  { to: "/#design-studio", label: "Design" },
  { to: "/size", label: "Find my size" },
  { to: "/try-on", label: "Try on" },
  { to: "/account/designs", label: "My designs" },
];

const SiteHeader = () => {
  const count = useCart((s) => s.items.length);
  const [open, setOpen] = useState(false);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      "font-body text-sm font-medium transition-colors hover:text-primary",
      isActive ? "text-primary" : "text-foreground/80",
    );

  return (
    <header className="print:hidden sticky top-0 z-40 bg-background/80 backdrop-blur-md border-b border-border/50">
      <div className="container mx-auto px-6 h-16 flex items-center justify-between gap-4">
        <Link to="/" className="font-display text-2xl font-bold text-foreground" onClick={() => setOpen(false)}>
          NAILed <span className="italic text-primary">IT</span>
        </Link>

        <nav className="hidden md:flex items-center gap-8" aria-label="Main">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={linkClass} end>
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            to="/account"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-primary/10 transition-colors"
            aria-label="Account"
          >
            <User className="w-5 h-5" />
          </Link>
          <Link
            to="/cart"
            className="relative w-10 h-10 rounded-full flex items-center justify-center hover:bg-primary/10 transition-colors"
            aria-label={`Bag, ${count} item${count === 1 ? "" : "s"}`}
          >
            <ShoppingBag className="w-5 h-5" />
            {count > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full gradient-coral text-primary-foreground text-xs font-semibold flex items-center justify-center">
                {count}
              </span>
            )}
          </Link>
          <button
            className="md:hidden w-10 h-10 rounded-full flex items-center justify-center hover:bg-primary/10"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
          >
            {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {open && (
        <nav className="md:hidden border-t border-border/50 px-6 py-4 flex flex-col gap-4 bg-background" aria-label="Mobile">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={linkClass} onClick={() => setOpen(false)} end>
              {l.label}
            </NavLink>
          ))}
        </nav>
      )}
    </header>
  );
};

export default SiteHeader;
