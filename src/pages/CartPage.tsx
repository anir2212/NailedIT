import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ImageOff, Trash2, Pencil, Info } from "lucide-react";
import { toast } from "sonner";
import PageShell from "@/components/layout/PageShell";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UV_CURING_SET, formatSGD } from "@/data/pricing";
import { useCart } from "@/store/cart";
import { useAccount } from "@/store/account";
import { useConfigurator } from "@/store/configurator";
import { buildOrderLines, capitalize, linesTotal, newId, newOrderNumber, setPrice } from "@/lib/order";
import { estimateDelivery, formatDeliveryRange } from "@/lib/delivery";
import { isBackendConfigured } from "@/lib/supabase";
import { track } from "@/lib/analytics";
import type { Order } from "@/types/order";

const SG_POSTAL = /^\d{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CartPage = () => {
  const { items, addons, removeItem, setAddon, clear } = useCart();
  const { profile, updateProfile, addOrder } = useAccount();
  const loadConfig = useConfigurator((s) => s.loadConfig);
  const navigate = useNavigate();
  const [consent, setConsent] = useState(Boolean(profile.pdpaConsentAt));
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const lines = buildOrderLines(items, addons);
  const total = linesTotal(lines);
  const delivery = estimateDelivery();

  if (items.length === 0) {
    return (
      <PageShell title="Your bag" intro="Your bag is empty." width="narrow">
        <Link to="/#design-studio" className="gradient-coral text-primary-foreground font-body font-semibold px-8 py-4 rounded-full inline-block">
          Design a set
        </Link>
      </PageShell>
    );
  }

  const validate = () => {
    const e: Record<string, string> = {};
    if (!profile.name.trim()) e.name = "Enter your name.";
    if (!EMAIL.test(profile.email.trim())) e.email = "Enter a valid email.";
    if (!/^[689]\d{7}$/.test(profile.phone.replace(/\s|\+65/g, ""))) e.phone = "Enter a Singapore mobile number.";
    if (!profile.line1.trim()) e.line1 = "Enter your address.";
    if (!SG_POSTAL.test(profile.postalCode.trim())) e.postalCode = "Enter a 6-digit postal code.";
    if (!consent) e.consent = "Please agree so we can process your order.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const placeOrder = async () => {
    if (!validate()) {
      toast.error("Please check the highlighted fields.");
      return;
    }
    const consentAt = profile.pdpaConsentAt ?? new Date().toISOString();
    updateProfile({ pdpaConsentAt: consentAt });
    track("checkout_started", { sets: items.length, total });
    setSubmitting(true);
    try {
      if (isBackendConfigured) {
        const { startBackendCheckout } = await import("@/lib/backendCheckout");
        await startBackendCheckout(profile.email.trim(), items, addons);
        return; // redirected to Stripe
      }
      // No payment backend yet: record a test order locally (no money taken).
      const now = new Date().toISOString();
      const order: Order = {
        id: newId(),
        number: newOrderNumber(),
        createdAt: now,
        status: "paid",
        email: profile.email.trim(),
        shipping: {
          name: profile.name.trim(),
          phone: profile.phone.trim(),
          line1: profile.line1.trim(),
          line2: profile.line2.trim() || undefined,
          postalCode: profile.postalCode.trim(),
        },
        items: items.map(({ id: _id, addedAt: _addedAt, ...config }) => config),
        addons,
        lines,
        total,
        batchCutoff: delivery.cutoff,
        estimatedDelivery: { from: delivery.from, to: delivery.to },
        events: [{ status: "paid", at: now, by: "system", note: "Test order: no payment taken." }],
        testOrder: true,
      };
      addOrder(order);
      clear();
      track("order_placed", { sets: order.items.length, total, test: true });
      navigate(`/checkout/success?order=${order.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const field = (id: keyof typeof profile & string, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={String(profile[id] ?? "")}
        onChange={(e) => updateProfile({ [id]: e.target.value })}
        aria-invalid={Boolean(errors[id])}
        aria-describedby={errors[id] ? `${id}-error` : undefined}
        {...props}
      />
      {errors[id] && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {errors[id]}
        </p>
      )}
    </div>
  );

  return (
    <PageShell title="Your bag" width="wide">
      <div className="grid lg:grid-cols-[1fr_380px] gap-8 items-start">
        <div className="space-y-4">
          {items.map((item) => (
            <div key={item.id} className="glass-card rounded-3xl p-5 flex gap-4 items-center">
              <div className="w-20 h-20 rounded-2xl overflow-hidden bg-muted flex items-center justify-center shrink-0">
                {item.design.image ? (
                  <img src={item.design.image} alt={item.design.name} className="w-full h-full object-cover" />
                ) : (
                  <ImageOff className="w-6 h-6 text-muted-foreground" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-display text-lg font-bold leading-tight">{item.design.name}</p>
                <p className="text-xs text-muted-foreground font-body mt-1">
                  {capitalize(item.shape)} · {capitalize(item.length)} · {capitalize(item.finish)}
                </p>
                <p className="text-xs text-muted-foreground font-body">
                  Sizes R: {Object.values(item.sizes.right).join("·")} / L: {Object.values(item.sizes.left).join("·")}
                  {item.spares.length > 0 && ` · +${item.spares.length} spare`}
                </p>
              </div>
              <p className="font-body font-semibold">{formatSGD(setPrice(item.design))}</p>
              <div className="flex flex-col gap-1">
                <button
                  onClick={() => {
                    loadConfig(item);
                    removeItem(item.id);
                    navigate("/", { state: { scrollToNails: true } });
                  }}
                  className="p-2 rounded-full hover:bg-primary/10"
                  aria-label={`Edit ${item.design.name}`}
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  onClick={() => removeItem(item.id)}
                  className="p-2 rounded-full hover:bg-destructive/10"
                  aria-label={`Remove ${item.design.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}

          <label className="glass-card rounded-3xl p-5 flex gap-4 items-center cursor-pointer">
            <Checkbox checked={addons.uvCuringSet} onCheckedChange={(v) => setAddon("uvCuringSet", v === true)} />
            <img src={UV_CURING_SET.image} alt="" className="w-14 h-14 rounded-xl object-cover" />
            <span className="flex-1 font-body">
              <span className="font-semibold block">{UV_CURING_SET.name}</span>
              <span className="text-xs text-muted-foreground">Makes your set last weeks longer.</span>
            </span>
            <span className="font-body font-semibold">{formatSGD(UV_CURING_SET.price)}</span>
          </label>

          <Link to="/#design-studio" className="inline-block font-body font-semibold text-primary underline underline-offset-4">
            + Add another set
          </Link>
        </div>

        <div className="glass-card rounded-3xl p-6 space-y-5 lg:sticky lg:top-24">
          <h2 className="font-display text-2xl font-bold">Checkout</h2>
          {field("name", "Full name", { autoComplete: "name" })}
          {field("email", "Email", { type: "email", autoComplete: "email" })}
          {field("phone", "Mobile", { type: "tel", autoComplete: "tel", placeholder: "9123 4567" })}
          {field("line1", "Address", { autoComplete: "address-line1", placeholder: "Block, street, unit" })}
          {field("line2", "Address line 2 (optional)", { autoComplete: "address-line2" })}
          {field("postalCode", "Postal code", { inputMode: "numeric", autoComplete: "postal-code", maxLength: 6 })}

          <div className="space-y-1.5">
            <label className="flex gap-3 items-start text-sm font-body">
              <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
              <span>
                I agree that NAILed IT may use my details and nail sizes to make and deliver my order, as described in the{" "}
                <Link to="/privacy" className="text-primary underline">privacy notice</Link>.
              </span>
            </label>
            {errors.consent && <p className="text-xs text-destructive">{errors.consent}</p>}
          </div>

          <div className="border-t border-border/40 pt-4 space-y-2 font-body text-sm">
            {lines.map((l, i) => (
              <div key={`${l.sku}-${i}`} className="flex justify-between gap-3">
                <span className="truncate">{l.name}</span>
                <span>{formatSGD(l.unitPrice * l.quantity)}</span>
              </div>
            ))}
            <div className="flex justify-between">
              <span>Delivery</span>
              <span>Free</span>
            </div>
            <div className="flex justify-between font-display text-lg font-bold pt-2">
              <span>Total</span>
              <span>{formatSGD(total)}</span>
            </div>
            <p className="text-xs text-muted-foreground">Arrives {formatDeliveryRange(delivery)}.</p>
          </div>

          {!isBackendConfigured && (
            <p className="flex gap-2 text-xs font-body bg-primary/10 text-foreground rounded-xl p-3">
              <Info className="w-4 h-4 shrink-0 text-primary" />
              Payments aren't switched on yet. Placing an order saves a test order in this browser; no money is taken.
            </p>
          )}

          <button
            onClick={placeOrder}
            disabled={submitting}
            className="w-full gradient-coral text-primary-foreground font-body font-semibold py-4 rounded-full text-lg shadow-lg disabled:opacity-60"
          >
            {submitting ? "Placing order…" : isBackendConfigured ? `Pay ${formatSGD(total)}` : "Place test order"}
          </button>
          <p className="text-xs text-center text-muted-foreground font-body">
            Covered by our <Link to="/fit-guarantee" className="underline">Fit Guarantee</Link>.
          </p>
        </div>
      </div>
    </PageShell>
  );
};

export default CartPage;
