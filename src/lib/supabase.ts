import { createClient, FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";
import type { NailFinish, NailLength, NailShape, HandSizes, SpareSize } from "@/types/nails";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True only when both Supabase env vars are set. The app must work (mock mode) when false. */
export const isBackendConfigured = Boolean(url && anonKey);

/** Supabase client, or null when the backend is not configured. */
export const supabase: SupabaseClient | null = isBackendConfigured
  ? createClient(url as string, anonKey as string)
  : null;

export interface CheckoutSetDraft {
  /** Snapshot of the chosen design. kind "catalog" is priced as a preset, anything else as custom. */
  design: { kind: "catalog" | "upload" | "request"; slug?: string; name?: string; image?: string; [key: string]: unknown };
  shape: NailShape;
  length: NailLength;
  finish: NailFinish;
  sizes: { left: HandSizes; right: HandSizes };
  spares?: SpareSize[];
  note?: string;
}

export interface CheckoutDraft {
  email: string;
  sets: CheckoutSetDraft[];
  /** Add-on SKUs, e.g. "uvCuringSet". Prices are decided server-side. */
  addons?: string[];
}

/** Calls the create-checkout edge function and returns the Stripe Checkout URL. */
export async function createCheckoutSession(draft: CheckoutDraft): Promise<string> {
  if (!supabase) {
    throw new Error("Checkout is not available yet: the backend is not configured (missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).");
  }
  const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>("create-checkout", {
    body: draft,
  });
  if (error) {
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      try {
        const body = (await error.context.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        // keep generic message
      }
    }
    throw new Error(message);
  }
  if (!data?.url) throw new Error(data?.error ?? "Checkout did not return a payment URL.");
  return data.url;
}
