// Creates a pending order + Stripe Checkout Session. Prices are computed HERE, never taken from the client.
import Stripe from "npm:stripe@^17";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

// Keep in sync with src/data/pricing.ts (PRICES * 100).
const PRICES_CENTS = { preset: 4800, custom: 5800 } as const;
const ADDONS: Record<string, { name: string; cents: number }> = {
  uvCuringSet: { name: "UV curing set", cents: 1990 },
};

const SHAPES = ["oval", "round", "square", "squoval", "almond", "stiletto", "coffin", "ballerina", "lipstick", "flare"];
const LENGTHS = ["short", "medium", "long"];
const FINISHES = ["glossy", "matte", "chrome", "cat-eye"];
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"];
const SIZE_LABELS = Array.from({ length: 12 }, (_, i) => String(i));

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

class ValidationError extends Error {}
function fail(msg: string): never {
  throw new ValidationError(msg);
}

function validateHand(hand: unknown, label: string): Record<string, string> {
  if (!isObj(hand)) fail(`sizes.${label} is missing`);
  const out: Record<string, string> = {};
  for (const f of FINGERS) {
    const v = String(hand[f] ?? "");
    if (!SIZE_LABELS.includes(v)) fail(`Missing or invalid size for ${label} ${f}`);
    out[f] = v;
  }
  return out;
}

type SetInput = {
  shape: string;
  length: string;
  finish: string;
  sizes: { left: Record<string, string>; right: Record<string, string> };
  spares: { hand: string; finger: string; size: string }[];
  design: Obj;
  kind: string;
  note: string;
};

function validateSet(set: unknown, label: string): SetInput {
  if (!isObj(set)) fail(`${label}: invalid set`);
  const shape = String(set.shape ?? "");
  const length = String(set.length ?? "");
  const finish = String(set.finish ?? "");
  if (!SHAPES.includes(shape)) fail(`${label}: invalid shape`);
  if (!LENGTHS.includes(length)) fail(`${label}: invalid length`);
  if (!FINISHES.includes(finish)) fail(`${label}: invalid finish`);

  if (!isObj(set.sizes)) fail(`${label}: sizes are required`);
  const sizes = { left: validateHand(set.sizes.left, "left"), right: validateHand(set.sizes.right, "right") };

  const spares: { hand: string; finger: string; size: string }[] = [];
  if (set.spares !== undefined) {
    if (!Array.isArray(set.spares) || set.spares.length > 10) fail(`${label}: invalid spares`);
    for (const s of set.spares) {
      if (!isObj(s) || !["left", "right"].includes(String(s.hand)) || !FINGERS.includes(String(s.finger)) ||
        !SIZE_LABELS.includes(String(s.size))) fail(`${label}: invalid spare size`);
      spares.push({ hand: String(s.hand), finger: String(s.finger), size: String(s.size) });
    }
  }

  if (!isObj(set.design)) fail(`${label}: design is required`);
  const kind = String(set.design.kind ?? "");
  if (!["catalog", "upload", "request"].includes(kind)) fail(`${label}: invalid design kind`);
  // Reject oversized snapshots (e.g. embedded data URLs); uploads should be sent as storage paths.
  if (JSON.stringify(set.design).length > 20_000) {
    fail(`${label}: design snapshot too large; upload the image to storage and send its path`);
  }
  const note = set.note === undefined || set.note === null ? "" : String(set.note).slice(0, 1000);
  return { shape, length, finish, sizes, spares, design: set.design as Obj, kind, note };
}

/** Accepts `{ email, sets: [...], addons }` or a single set at the top level. */
function validate(body: unknown) {
  if (!isObj(body)) fail("Invalid request body");
  const email = String(body.email ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail("A valid email is required");

  const rawSets = Array.isArray(body.sets) ? body.sets : [body];
  if (rawSets.length === 0 || rawSets.length > 5) fail("Order between 1 and 5 nail sets");
  const sets = rawSets.map((s, i) => validateSet(s, `Set ${i + 1}`));

  const addonSkus: string[] = [];
  if (body.addons !== undefined) {
    if (!Array.isArray(body.addons) || body.addons.length > 10) fail("Invalid addons");
    for (const a of body.addons) {
      const sku = typeof a === "string" ? a : isObj(a) ? String(a.sku ?? "") : "";
      if (!ADDONS[sku]) fail(`Unknown add-on: ${sku}`);
      addonSkus.push(sku);
    }
  }
  return { email, sets, addonSkus };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const siteUrl = (Deno.env.get("SITE_URL") ?? "").replace(/\/+$/, "");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!stripeKey || !siteUrl || !supabaseUrl || !serviceKey) {
    console.error("create-checkout: missing STRIPE_SECRET_KEY / SITE_URL / Supabase env");
    return json({ error: "Server is not configured" }, 500);
  }

  let input: ReturnType<typeof validate>;
  try {
    input = validate(await req.json());
  } catch (e) {
    if (e instanceof ValidationError) return json({ error: e.message }, 400);
    return json({ error: "Invalid JSON" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Optional login: resolve user from the bearer token (the anon key is not a user, so it yields null).
  let userId: string | null = null;
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (token) {
    const { data } = await admin.auth.getUser(token);
    userId = data?.user?.id ?? null;
  }

  // Server-side pricing.
  const items = [
    ...input.sets.map((set) => ({
      kind: "nail_set" as const,
      sku: set.kind === "catalog" ? "preset" : "custom",
      name: `${set.kind === "catalog" ? "Preset" : "Custom"} press-on set (${set.shape}, ${set.length}, ${set.finish})`,
      unit_price_cents: set.kind === "catalog" ? PRICES_CENTS.preset : PRICES_CENTS.custom,
      quantity: 1,
      // Full per-set spec for the studio (design, shape, length, finish, sizes, spares, note).
      config: set,
    })),
    ...input.addonSkus.map((sku) => ({
      kind: "addon" as const,
      sku,
      name: ADDONS[sku].name,
      unit_price_cents: ADDONS[sku].cents,
      quantity: 1,
      config: null,
    })),
  ];
  const first = input.sets[0];
  const subtotal = items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);

  const orderId = crypto.randomUUID();
  const { error: orderErr } = await admin.from("orders").insert({
    id: orderId,
    user_id: userId,
    email: input.email,
    status: "pending_payment",
    shape: first.shape,
    length: first.length,
    finish: first.finish,
    sizes: first.sizes,
    spares: first.spares,
    design: first.design,
    note: input.sets.map((s, i) => (s.note ? `Set ${i + 1}: ${s.note}` : "")).filter(Boolean).join("\n"),
    subtotal_cents: subtotal,
    total_cents: subtotal, // shipping is free at launch
    currency: "sgd",
  });
  if (orderErr) {
    console.error("order insert failed", orderErr);
    return json({ error: "Could not create order" }, 500);
  }
  const { error: itemsErr } = await admin.from("order_items").insert(items.map((i) => ({ ...i, order_id: orderId })));
  if (itemsErr) {
    console.error("order_items insert failed", itemsErr);
    await admin.from("orders").delete().eq("id", orderId);
    return json({ error: "Could not create order" }, 500);
  }

  try {
    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      currency: "sgd",
      payment_method_types: ["card", "paynow"],
      customer_email: input.email,
      line_items: items.map((i) => ({
        quantity: i.quantity,
        price_data: { currency: "sgd", unit_amount: i.unit_price_cents, product_data: { name: i.name } },
      })),
      shipping_address_collection: { allowed_countries: ["SG"] },
      metadata: { order_id: orderId },
      payment_intent_data: { metadata: { order_id: orderId } },
      success_url: `${siteUrl}/checkout/success?order=${orderId}`,
      cancel_url: `${siteUrl}/cart`,
    });
    const { error: updErr } = await admin.from("orders").update({ stripe_session_id: session.id }).eq("id", orderId);
    if (updErr) console.error("could not store stripe_session_id", updErr);
    return json({ url: session.url, orderId });
  } catch (e) {
    console.error("stripe session failed", e);
    await admin.from("orders").update({ status: "cancelled" }).eq("id", orderId);
    return json({ error: "Could not start payment" }, 502);
  }
});
