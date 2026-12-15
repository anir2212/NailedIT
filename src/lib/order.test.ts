import { describe, expect, it } from "vitest";
import { buildOrderLines, linesTotal, missingSizes, newOrderNumber } from "./order";
import { emptyHandSizes } from "@/types/nails";
import type { NailSetConfig } from "@/types/order";

const full = { Thumb: "2", Index: "5", Middle: "4", Ring: "6", Pinky: "8" };

const item = (type: "preset" | "custom"): NailSetConfig => ({
  design: { type, name: type, image: "" },
  shape: "almond",
  length: "medium",
  finish: "glossy",
  sizes: { left: full, right: full },
  spares: [],
});

describe("order helpers", () => {
  it("lists missing sizes per hand", () => {
    expect(missingSizes({ left: full, right: { ...emptyHandSizes(), Thumb: "1" } })).toEqual([
      "Right Index",
      "Right Middle",
      "Right Ring",
      "Right Pinky",
    ]);
    expect(missingSizes({ left: full, right: full })).toEqual([]);
  });

  it("prices sets and add-ons", () => {
    const lines = buildOrderLines([item("preset"), item("custom")], { uvCuringSet: true });
    expect(lines.map((l) => l.sku)).toEqual(["set-preset", "set-custom", "uv-curing-set"]);
    expect(linesTotal(lines)).toBe(125.9);
  });

  it("makes readable order numbers", () => {
    expect(newOrderNumber()).toMatch(/^NIT-[2-9A-HJ-NP-Z]{5}$/);
  });
});
