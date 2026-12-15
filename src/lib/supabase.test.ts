import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckoutDraft } from "./supabase";

const draft = {} as CheckoutDraft;

describe("supabase helper when backend is not configured", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("reports not configured and exposes a null client", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    vi.resetModules();
    const mod = await import("./supabase");
    expect(mod.isBackendConfigured).toBe(false);
    expect(mod.supabase).toBeNull();
  });

  it("createCheckoutSession throws a clear error", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    vi.resetModules();
    const mod = await import("./supabase");
    await expect(mod.createCheckoutSession(draft)).rejects.toThrow(/not configured/i);
  });

  it("is configured when both vars are set", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key");
    vi.resetModules();
    const mod = await import("./supabase");
    expect(mod.isBackendConfigured).toBe(true);
    expect(mod.supabase).not.toBeNull();
  });
});
