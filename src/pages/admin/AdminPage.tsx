import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { FileText, ImagePlus, ShieldAlert } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SetSummary, StatusBadge } from "@/components/orders/OrderParts";
import { formatDateTime } from "@/lib/order";
import { useAccount } from "@/store/account";
import { formatSGD } from "@/data/pricing";
import { formatShortDate } from "@/lib/delivery";
import { fileToDataUrl } from "@/lib/image";
import { isBackendConfigured } from "@/lib/supabase";
import { ORDER_STATUSES, ORDER_STATUS_LABELS, type Order, type OrderStatus } from "@/types/order";

// Statuses an admin moves an order through, in order.
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: "sent_to_studio",
  sent_to_studio: "in_production",
  changes_requested: "in_production",
  proof_approved: "shipped",
  shipped: "delivered",
};

const OrderCard = ({ order }: { order: Order }) => {
  const addOrderEvent = useAccount((s) => s.addOrderEvent);
  const updateOrder = useAccount((s) => s.updateOrder);
  const fileRef = useRef<HTMLInputElement>(null);
  const [tracking, setTracking] = useState(order.trackingNumber ?? "");
  const next = NEXT_STATUS[order.status];

  const uploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const proofImage = await fileToDataUrl(file, 1200);
      addOrderEvent(order.id, { status: "proof_uploaded", by: "admin", proofImage });
      toast.success(`Proof sent to the customer for ${order.number}.`);
    } catch {
      toast.error("Could not read that photo.");
    }
  };

  const latestChange = [...order.events].reverse().find((ev) => ev.status === "changes_requested");

  return (
    <div className="glass-card rounded-3xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="font-body">
          <p className="font-semibold">
            {order.number} {order.testOrder && <span className="text-xs text-muted-foreground">(test)</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            {formatDateTime(order.createdAt)} · {order.shipping.name} · {formatSGD(order.total)}
          </p>
        </div>
        <StatusBadge status={order.status} />
      </div>

      {order.items.map((item, i) => (
        <SetSummary key={i} item={item} showSizes />
      ))}

      {order.status === "changes_requested" && latestChange?.note && (
        <p className="text-sm font-body bg-amber-50 border border-amber-200 rounded-xl p-3">
          Customer asked: “{latestChange.note}”
        </p>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        {next && (
          <button
            onClick={() => addOrderEvent(order.id, { status: next, by: "admin" })}
            className="gradient-coral text-primary-foreground text-sm font-body font-semibold px-4 py-2 rounded-full"
          >
            Mark {ORDER_STATUS_LABELS[next].toLowerCase()}
          </button>
        )}
        {(order.status === "in_production" || order.status === "changes_requested") && (
          <>
            <button
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 border-2 border-primary/40 text-sm font-body font-semibold px-4 py-2 rounded-full"
            >
              <ImagePlus className="w-4 h-4" /> Upload proof photo
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={uploadProof} />
          </>
        )}
        <Link
          to={`/admin/orders/${order.id}/spec`}
          className="inline-flex items-center gap-1.5 border border-border text-sm font-body font-semibold px-4 py-2 rounded-full hover:border-primary/40"
        >
          <FileText className="w-4 h-4" /> Spec sheet
        </Link>
        <Select
          value={order.status}
          onValueChange={(v) => addOrderEvent(order.id, { status: v as OrderStatus, by: "admin", note: "Status set manually" })}
        >
          <SelectTrigger className="w-auto h-9 rounded-full text-xs" aria-label="Set status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ORDER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {ORDER_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {(order.status === "proof_approved" || order.status === "shipped") && (
        <div className="flex gap-2">
          <Input placeholder="Tracking number" value={tracking} onChange={(e) => setTracking(e.target.value)} className="max-w-xs" />
          <button
            onClick={() => {
              updateOrder(order.id, { trackingNumber: tracking.trim() || undefined });
              toast.success("Tracking number saved.");
            }}
            className="border border-border text-sm font-body font-semibold px-4 rounded-full"
          >
            Save
          </button>
        </div>
      )}
    </div>
  );
};

const AdminPage = () => {
  const orders = useAccount((s) => s.orders);
  const addOrderEvent = useAccount((s) => s.addOrderEvent);
  const [filter, setFilter] = useState<"open" | "all">("open");

  const batches = useMemo(() => {
    const visible = orders.filter((o) => filter === "all" || !["delivered", "cancelled"].includes(o.status));
    const map = new Map<string, Order[]>();
    for (const o of visible) map.set(o.batchCutoff, [...(map.get(o.batchCutoff) ?? []), o]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [orders, filter]);

  return (
    <PageShell eyebrow="Admin" title="Orders & batches" width="wide">
      {!isBackendConfigured && (
        <p className="flex gap-2 text-sm font-body bg-primary/10 rounded-xl p-3 mb-6">
          <ShieldAlert className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          Demo admin: shows test orders saved in this browser. Once the backend is connected, this page will list all
          orders and require an admin account.
        </p>
      )}

      <div className="flex gap-2 mb-6">
        {(["open", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-full text-sm font-body font-semibold border-2 ${filter === f ? "border-primary bg-primary/10" : "border-border"}`}
          >
            {f === "open" ? "Open orders" : "All orders"}
          </button>
        ))}
      </div>

      {batches.length === 0 && <p className="font-body text-muted-foreground">No orders yet.</p>}

      <div className="space-y-10">
        {batches.map(([cutoff, batchOrders]) => {
          const ready = batchOrders.filter((o) => o.status === "paid");
          return (
            <section key={cutoff} aria-labelledby={`batch-${cutoff}`}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 id={`batch-${cutoff}`} className="font-display text-2xl font-bold">
                  Batch closing {formatShortDate(cutoff)}{" "}
                  <span className="text-base font-body font-normal text-muted-foreground">
                    · {batchOrders.length} order{batchOrders.length === 1 ? "" : "s"},{" "}
                    {batchOrders.reduce((n, o) => n + o.items.length, 0)} sets
                  </span>
                </h2>
                {ready.length > 0 && (
                  <button
                    onClick={() => {
                      ready.forEach((o) => addOrderEvent(o.id, { status: "sent_to_studio", by: "admin" }));
                      toast.success(`${ready.length} order(s) sent to the studio.`);
                    }}
                    className="gradient-coral text-primary-foreground text-sm font-body font-semibold px-4 py-2 rounded-full"
                  >
                    Send {ready.length} new to studio
                  </button>
                )}
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                {batchOrders.map((o) => (
                  <OrderCard key={o.id} order={o} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </PageShell>
  );
};

export default AdminPage;
