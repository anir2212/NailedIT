import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { RotateCcw, Truck } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import { Textarea } from "@/components/ui/textarea";
import { OrderTimeline, SetSummary, StatusBadge } from "@/components/orders/OrderParts";
import { useAccount } from "@/store/account";
import { useCart } from "@/store/cart";
import { formatSGD } from "@/data/pricing";
import { formatDeliveryRange } from "@/lib/delivery";
import { track } from "@/lib/analytics";

const OrderDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const order = useAccount((s) => s.orders.find((o) => o.id === id));
  const addOrderEvent = useAccount((s) => s.addOrderEvent);
  const addItem = useCart((s) => s.addItem);
  const navigate = useNavigate();
  const [changes, setChanges] = useState("");

  if (!order) {
    return (
      <PageShell title="Order not found" width="narrow">
        <Link to="/account/orders" className="text-primary underline font-body">Back to orders</Link>
      </PageShell>
    );
  }

  const latestProof = [...order.events].reverse().find((e) => e.proofImage)?.proofImage;

  const reorder = () => {
    order.items.forEach((item) => addItem(item));
    track("reorder", { sets: order.items.length });
    toast.success("Added to your bag with the same sizes.");
    navigate("/cart");
  };

  return (
    <PageShell
      eyebrow="Order"
      title={order.number}
      intro={
        <span className="flex flex-wrap items-center gap-3">
          <StatusBadge status={order.status} />
          <span className="text-base">Estimated delivery {formatDeliveryRange(order.estimatedDelivery)}</span>
        </span>
      }
      width="default"
    >
      {order.testOrder && (
        <p className="text-sm font-body bg-primary/10 rounded-xl p-3 mb-6">Test order: no payment was taken.</p>
      )}

      {order.status === "proof_uploaded" && (
        <div className="glass-card rounded-3xl p-6 mb-6 space-y-4 border-2 border-amber-300">
          <h2 className="font-display text-2xl font-bold">Your proof is ready</h2>
          {latestProof && <img src={latestProof} alt="Proof photo of your finished set" className="w-full max-w-sm rounded-2xl" />}
          <p className="font-body text-sm">Check the colours, design and shape. We only ship once you approve.</p>
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={() => {
                addOrderEvent(order.id, { status: "proof_approved", by: "customer" });
                toast.success("Approved! We'll ship your set in the next shipment.");
              }}
              className="gradient-coral text-primary-foreground font-body font-semibold px-6 py-3 rounded-full"
            >
              Approve and ship
            </button>
          </div>
          <div className="space-y-2">
            <Textarea
              placeholder="What should we change? e.g. make the pink lighter"
              value={changes}
              maxLength={1000}
              onChange={(e) => setChanges(e.target.value)}
            />
            <button
              disabled={!changes.trim()}
              onClick={() => {
                addOrderEvent(order.id, { status: "changes_requested", by: "customer", note: changes.trim() });
                setChanges("");
                toast.success("Thanks, the artist will update your set and send a new proof.");
              }}
              className="border-2 border-primary/40 font-body font-semibold px-6 py-2.5 rounded-full disabled:opacity-50"
            >
              Request changes
            </button>
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-[1fr_300px] gap-6 items-start">
        <div className="glass-card rounded-3xl p-6 space-y-6">
          {order.items.map((item, i) => (
            <SetSummary key={i} item={item} showSizes />
          ))}
          <div className="border-t border-border/40 pt-4 space-y-1 font-body text-sm">
            {order.lines.map((l, i) => (
              <div key={i} className="flex justify-between">
                <span>{l.name}</span>
                <span>{formatSGD(l.unitPrice * l.quantity)}</span>
              </div>
            ))}
            <div className="flex justify-between font-display text-lg font-bold pt-2">
              <span>Total</span>
              <span>{formatSGD(order.total)}</span>
            </div>
          </div>
          {order.trackingNumber && (
            <p className="flex items-center gap-2 font-body text-sm">
              <Truck className="w-4 h-4 text-primary" /> Tracking number: <strong>{order.trackingNumber}</strong>
            </p>
          )}
          <button onClick={reorder} className="inline-flex items-center gap-2 border-2 border-primary/40 font-body font-semibold px-6 py-2.5 rounded-full hover:bg-primary/5">
            <RotateCcw className="w-4 h-4" /> Reorder this
          </button>
        </div>
        <div className="glass-card rounded-3xl p-6">
          <h2 className="font-display text-xl font-bold mb-4">Timeline</h2>
          <OrderTimeline events={order.events} />
        </div>
      </div>
    </PageShell>
  );
};

export default OrderDetailPage;
