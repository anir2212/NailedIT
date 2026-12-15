import { describe, expect, it } from "vitest";
import { FINGERS } from "@/types/nails";
import { CURVATURE_ALLOWANCE_MM, SIZE_CHART_MM, buildSizingProfile, widthToSize } from "./sizeChart";

const A = CURVATURE_ALLOWANCE_MM;

describe("widthToSize", () => {
  it("has the chart values", () => {
    expect(SIZE_CHART_MM["0"]).toBe(13.5);
    expect(SIZE_CHART_MM["11"]).toBe(7);
  });

  it("adds curvature allowance and picks the smallest nail that is wide enough", () => {
    // 9.2 + 0.5 = 9.7 -> size 5 (10), not size 6 (9.5)
    expect(widthToSize(9.2).size).toBe("5");
    expect(widthToSize(9.0).size).toBe("6"); // need 9.5 exactly fits 6
  });

  it("never picks a nail narrower than the nail", () => {
    for (let mm = 6; mm <= 13; mm += 0.07) {
      const r = widthToSize(mm);
      if (!r.outOfRange) expect(SIZE_CHART_MM[r.size]).toBeGreaterThanOrEqual(mm + A - 1e-6);
    }
  });

  it("flags borderline with the adjacent spare", () => {
    // need 9.5 sits exactly on the size 6 width: a wider nail (5) is the spare
    expect(widthToSize(9.0)).toMatchObject({ size: "6", borderline: true, spare: "5" });
    // need 9.2: 0.3 mm of slack in size 6 -> comfortable, no spare
    expect(widthToSize(8.7)).toMatchObject({ size: "6", borderline: false });
    // need 9.85: only 0.15 mm slack in size 5 (10 mm) -> wider spare 4
    expect(widthToSize(9.35)).toMatchObject({ size: "5", borderline: true, spare: "4" });
  });

  it("is not borderline when no neighbour exists on the close side", () => {
    // size 0 has no wider neighbour and need 13.4 is 0.9 from the next boundary
    expect(widthToSize(12.9)).toMatchObject({ size: "0", borderline: false, outOfRange: false });
  });

  it("clamps out of range", () => {
    expect(widthToSize(20)).toMatchObject({ size: "0", outOfRange: true, borderline: false });
    expect(widthToSize(3)).toMatchObject({ size: "11", outOfRange: true });
    expect(widthToSize(6.5).outOfRange).toBe(false); // need 7 -> size 11
    expect(widthToSize(6.5).size).toBe("11");
  });
});

describe("buildSizingProfile", () => {
  const widths = { Thumb: 13, Index: 10, Middle: 10.5, Ring: 9.5, Pinky: 7.5 };

  it("mirrors a single hand and notes it", () => {
    const { profile, notes } = buildSizingProfile({ right: widths }, new Date("2026-01-01T00:00:00Z"));
    expect(profile.method).toBe("photo");
    expect(profile.left).toEqual(profile.right);
    expect(profile.right.Thumb).toBe("0");
    expect(notes.some((n) => /mirrored/.test(n))).toBe(true);
    expect(profile.widthsMm?.left).toBeUndefined();
    expect(profile.updatedAt).toBe("2026-01-01T00:00:00.000Z");
    FINGERS.forEach((f) => expect(profile.left[f]).not.toBe(""));
    // spares mirrored to both hands
    const rs = profile.spares.filter((s) => s.hand === "right").length;
    expect(profile.spares.filter((s) => s.hand === "left").length).toBe(rs);
  });

  it("keeps both hands independent", () => {
    const { profile, notes } = buildSizingProfile({ left: widths, right: { ...widths, Thumb: 11 } });
    expect(profile.left.Thumb).not.toBe(profile.right.Thumb);
    expect(notes.some((n) => /mirrored/.test(n))).toBe(false);
  });

  it("throws with no hands", () => {
    expect(() => buildSizingProfile({})).toThrow();
  });
});
