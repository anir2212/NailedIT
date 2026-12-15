import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { PartyPopper, Package } from "lucide-react";
import { useAccount } from "@/store/account";
import { useCart } from "@/store/cart";
import { formatDeliveryRange } from "@/lib/delivery";
import { isBackendConfigured } from "@/lib/supabase";

const CheckoutSuccessPage = () => {
  const [params] = useSearchParams();
  const orderId = params.get("order");
  const order = useAccount((s) => s.orders.find((o) => o.id === orderId));
  const clearCart = useCart((s) => s.clear);

  // After a real Stripe payment, the bag is cleared on return.
  useEffect(() => {
    if (isBackendConfigured && orderId) clearCart();
  }, [orderId, clearCart]);

  return (
    <section className="min-h-[calc(100vh-4rem)] gradient-hero flex items-center justify-center">
      <motion.div
        className="text-center px-6 max-w-md py-16"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.6 }}
      >
        <div className="w-20 h-20 rounded-full gradient-coral flex items-center justify-center mx-auto mb-8">
          <PartyPopper className="w-10 h-10 text-primary-foreground" />
        </div>
        <h1 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-4">
          You <span className="italic text-primary">NAILed</span> IT!
        </h1>
        <p className="text-lg text-muted-foreground font-body mb-8 leading-relaxed">
          Your order is in. Our nail artist will send a proof photo for you to approve before your set ships.
        </p>

        {order && (
          <div className="glass-card rounded-2xl p-6 mb-8 text-left space-y-2">
            <div className="flex items-center gap-3">
              <Package className="w-5 h-5 text-primary" />
              <span className="font-body font-semibold">Order {order.number}</span>
            </div>
            <p className="text-sm text-muted-foreground font-body">
              {order.items.length} set{order.items.length === 1 ? "" : "s"} · arrives {formatDeliveryRange(order.estimatedDelivery)}
            </p>
            {order.testOrder && (
              <p className="text-xs font-body bg-primary/10 rounded-lg p-2">Test order: no payment was taken.</p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 items-center">
          <Link
            to={order ? `/account/orders/${order.id}` : "/account/orders"}
            className="gradient-coral text-primary-foreground font-body font-semibold px-8 py-3 rounded-full"
          >
            Track my order
          </Link>
          <Link to="/#design-studio" className="font-body font-semibold text-primary underline underline-offset-4">
            Design another set
          </Link>
        </div>
      </motion.div>
    </section>
  );
};

export default CheckoutSuccessPage;
