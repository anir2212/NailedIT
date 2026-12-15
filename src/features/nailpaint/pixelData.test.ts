import { describe, expect, it } from "vitest";
import { zip } from "@/lib/zip";
import { fitNail } from "./nailSurface";
import { measurePixels } from "./pixelData";

const read = (blob: Blob) => new Promise<Uint8Array>((done) => {
  const reader = new FileReader();
  reader.onload = () => done(new Uint8Array(reader.result as ArrayBuffer));
  reader.readAsArrayBuffer(blob);
});

describe("measurePixels", () => {
  it("lists nail pixels and anything else that changed, and nothing more", async () => {
    const [width, height] = [100, 120];
    const photo = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(200) };
    const mask = { x0: 30, y0: 30, w: 40, h: 60, data: new Float32Array(40 * 60).fill(1) };
    const worn = { width, height, data: photo.data.slice() };
    for (let y = 25; y < 90; y++) for (let x = 30; x < 70; x++) worn.data.set([120, 0, 30], (y * width + x) * 4);
    const { csv, summary } = measurePixels(photo, [{ name: "Index", mask, fit: fitNail(mask)! }], [{ name: "new", image: worn }]);
    const rows = new TextDecoder().decode(await read(csv)).trim().split("\n");
    expect(rows).toHaveLength(1 + 40 * 65);
    expect(new Set(rows.map((r) => r.split(",").length)).size).toBe(1);
    expect(rows.filter((r) => r.includes(",outside,"))).toHaveLength(40 * 5);
    expect(summary[0].pixels_on_nail).toBe(40 * 60);
    expect(summary[0]).toHaveProperty("new.shine_share", 0);
  });
});

describe("zip", () => {
  it("writes the files with the right names and sizes", async () => {
    const bytes = await read(await zip([{ name: "a.txt", data: new TextEncoder().encode("hello") }, { name: "b.png", data: new Uint8Array([1, 2, 3]) }]));
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 3, 4]);
    const end = new DataView(bytes.buffer, bytes.length - 22);
    expect(end.getUint32(0, true)).toBe(0x06054b50);
    expect(end.getUint16(10, true)).toBe(2);
    expect(end.getUint32(16, true) + end.getUint32(12, true)).toBe(bytes.length - 22);
  });
});
