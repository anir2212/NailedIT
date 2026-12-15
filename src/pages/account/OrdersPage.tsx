import { Link } from "react-router-dom";
import PageShell from "@/components/layout/PageShell";
import AccountNav from "./AccountNav";
import { StatusBadge } from "@/components/orders/OrderParts";
import { formatDateTime } from "@/lib/order";
import { useAccount } from "@/store/account";
import { formatSGD } from "@/data/pricing";

const OrdersPage = () => {
  const orders = useAccount((s) => s.orders);

  return (
    <PageShell eyebrow="Account" title="Orders" width="default">
      <AccountNav />
      {orders.length === 0 ? (
        <p className="font-body text-muted-foreground">
          No orders yet. <Link to="/#design-studio" className="text-primary underline">Design your first set</Link>
        </p>
      ) : (
        <ul className="space-y-4">
          {orders.map((o) => (
            <li key={o.id}>
              <Link
                to={`/account/orders/${o.id}`}
                className="glass-card rounded-3xl p-5 flex flex-wrap gap-4 items-center justify-between hover:border-primary/40 transition-colors"
              >
                <div className="flex items-center gap-4">
                  <div className="flex -space-x-3">
                    {o.items.slice(0, 3).map((item, i) =>
                      item.design.image ? (
                        <img key={i} src={item.design.image} alt="" className="w-12 h-12 rounded-xl object-cover border-2 border-background" />
                      ) : (
                        <span key={i} className="w-12 h-12 rounded-xl bg-muted border-2 border-background" />
                      ),
                    )}
                  </div>
                  <div className="font-body">
                    <p className="font-semibold">{o.number}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(o.createdAt)} · {o.items.length} set{o.items.length === 1 ? "" : "s"} · {formatSGD(o.total)}
                    </p>
                  </div>
                </div>
                <StatusBadge status={o.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
};

export default OrdersPage;
