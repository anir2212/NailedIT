import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";

const tabs = [
  { to: "/account", label: "Profile & sizes" },
  { to: "/account/designs", label: "My designs" },
  { to: "/account/orders", label: "Orders" },
];

const AccountNav = () => (
  <nav className="flex gap-2 mb-8 overflow-x-auto" aria-label="Account">
    {tabs.map((t) => (
      <NavLink
        key={t.to}
        to={t.to}
        end
        className={({ isActive }) =>
          cn(
            "px-4 py-2 rounded-full font-body text-sm font-semibold whitespace-nowrap border-2 transition-colors",
            isActive ? "border-primary bg-primary/10" : "border-border hover:border-primary/30",
          )
        }
      >
        {t.label}
      </NavLink>
    ))}
  </nav>
);

export default AccountNav;
