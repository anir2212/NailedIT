import { describe, expect, it } from "vitest";
import { batchCutoffDate, estimateDelivery } from "./delivery";

describe("delivery estimate", () => {
  it("uses the coming Sunday as the cutoff", () => {
    // Tuesday 8 Dec 2026, 10:00 SGT
    expect(batchCutoffDate(new Date("2026-12-08T02:00:00Z"))).toBe("2026-12-13");
  });

  it("keeps Sunday orders in that Sunday's batch, using Singapore time", () => {
    // Sunday 13 Dec 2026, 23:30 SGT (15:30 UTC)
    expect(batchCutoffDate(new Date("2026-12-13T15:30:00Z"))).toBe("2026-12-13");
    // Monday 14 Dec 2026, 00:30 SGT (Sunday 16:30 UTC) rolls to the next batch
    expect(batchCutoffDate(new Date("2026-12-13T16:30:00Z"))).toBe("2026-12-20");
  });

  it("delivers 9–12 days after the cutoff", () => {
    expect(estimateDelivery(new Date("2026-12-08T02:00:00Z"))).toEqual({
      cutoff: "2026-12-13",
      from: "2026-12-22",
      to: "2026-12-25",
    });
  });
});
