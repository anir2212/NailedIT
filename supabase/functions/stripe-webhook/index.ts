// Stripe webhook: marks orders paid. Deploy with --no-verify-jwt (Stripe has no Supabase JWT).
import Stripe from "npm:stripe@^17";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cryptoProvider = Stripe.createSubtleCryptoProvider();

type Addr = { name?: string | null; address?: Record<string, unknown> | null } | null | undefined;

async function sendConfirmation(email: string, orderId: string, totalCents: number) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) {
    console.log(`RESEND_API_KEY not set; skipping confirmation email for order ${orderId}`);
    return;
  }
  const from = Deno.env.get("RESEND_FROM") ?? "NailedIT <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [email],
        subject: `NailedIT order confirmed (#${orderId.slice(0, 8)})`,
        html: `<p>Thank you! We received your payment of S$${(totalCents / 100).toFixed(2)}.</p>
<p>Your made-to-order set goes into the next production batch. We will email you a proof photo to approve before it ships.</p>
<p>Order reference: ${orderId}</p>`,
      }),
    });
    if (!res.ok) console.error("Resend error", res.status, await res.text());
  } catch (e) {
    console.error("Resend request failed", e);
  }
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !stripeKey || !supabaseUrl || !serviceKey) {
    console.error("stripe-webhook: missing env");
    return new Response("Server not configured", { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });
  const body = await req.text(); // raw body is required for signature verification

  const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, secret, undefined, cryptoProvider);
  } catch (e) {
    console.error("Invalid Stripe signature", e);
    return new Response("Invalid signature", { status: 400 });
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status !== "paid") break; // async method not settled yet
        const orderId = session.metadata?.order_id;
        if (!orderId) {
          console.error("session without order_id metadata", session.id);
          break;
        }
        const s = session as unknown as {
          shipping_details?: Addr;
          collected_information?: { shipping_details?: Addr };
        };
        const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? null;
        const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;

        // Conditional update makes this idempotent: only the first delivery matches status = pending_payment.
        const { data: updated, error } = await admin
          .from("orders")
          .update({
            status: "paid",
            stripe_payment_intent: pi,
            shipping_address: ship ? { name: ship.name ?? null, ...(ship.address ?? {}) } : null,
            stripe_session_id: session.id,
          })
          .eq("id", orderId)
          .eq("status", "pending_payment")
          .select("id,email,total_cents")
          .maybeSingle();
        if (error) throw error;
        if (!updated) {
          console.log(`order ${orderId} already processed or not pending; ignoring`);
          break;
        }
        const { error: evErr } = await admin.from("order_events").insert({ order_id: orderId, status: "paid", note: "Payment received" });
        if (evErr) throw evErr;
        await sendConfirmation(updated.email, orderId, updated.total_cents);
        break;
      }
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = session.metadata?.order_id;
        if (!orderId) break;
        const { data: cancelled } = await admin
          .from("orders").update({ status: "cancelled" })
          .eq("id", orderId).eq("status", "pending_payment").select("id").maybeSingle();
        if (cancelled) await admin.from("order_events").insert({ order_id: orderId, status: "cancelled", note: "Checkout expired" });
        break;
      }
      default:
        break;
    }
  } catch (e) {
    console.error("webhook handler failed", e);
    return new Response("Handler error", { status: 500 }); // Stripe will retry
  }
  return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json" } });
});
