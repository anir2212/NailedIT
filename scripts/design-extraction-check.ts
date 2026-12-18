/**
 * Design extraction check: paints known designs onto made-up nail photos,
 * reads them back with the try-on lab's code and prints how far off they are.
 *
 *   npx vite-node scripts/design-extraction-check.ts [--reader v1|v2] [--out prototype-results/design-check] [--json] [--set tuned|held-out]
 *
 * --reader picks the reader: v1 (the default) is the one the app uses, the
 * 17 Dec reader; v2 is the experimental one (`designReaderV2`), which the app
 * only uses on /lab/try-on?reader=v2.
 *
 * Besides the flat-colour designs in designCheck.ts it borrows a few patches of
 * nail art from the shop's own pictures in src/assets (decoded with macOS `sips`;
 * skipped elsewhere). --out writes one comparison picture per design: made-up
 * photo, design as painted, design as read, and as read and refitted to a short
 * nail. Keep that folder out of git (prototype-results/ is ignored).
 *
 * Columns: error = median ΔE76 painted vs read over the inside of the nail;
 * reflection = what is left of the photo's reflection (worst column, ΔE76
 * against the same design read from a photo without one); cast = ΔE76 between
 * mean colours; overlap / upsideDown = mean region overlap as read and turned
 * round; motifArea / motifMoved / motifBend / motifColour = worst motif's area
 * read / painted, shift of its middle and of its worst row in nail widths, and
 * ΔE76; kept = share of the nail's length and width the design was read from
 * (the rest is not stretched over: it takes the paint at the nearest edge).
 *
 * Cases come in two sets. "tuned" are the designs the reader was adjusted
 * on; "held-out" (HELD_OUT in designCheck.ts) are other designs under other
 * light, for checking that a change holds beyond them. Report them apart.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { DESIGNS, FRONT_ASPECT, HELD_OUT, reflectionLeft, roundTrip, type PhotoOptions, type RGB, type TestDesign } from "../src/features/nailpaint/designCheck";
import { HALF_ARC } from "../src/features/nailpaint/nailSurface";

const args = process.argv.slice(2);
const outDir = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const asJson = args.includes("--json");
const only = args.includes("--set") ? args[args.indexOf("--set") + 1] : null;
const reader = args.includes("--reader") ? args[args.indexOf("--reader") + 1] : "v1";
if (reader !== "v1" && reader !== "v2") throw new Error(`--reader is v1 or v2, not ${reader}`);
const designReaderV2 = reader === "v2";

/** Patches of nail art inside one nail of a shop picture: file, then x0, y0, x1, y1 in its 512 px frame. */
const PATCHES: [string, number, number, number, number][] = [
  ["marble-white", 215, 120, 272, 290],
  ["floral-daisy", 298, 258, 345, 380],
  ["seasonal-star", 182, 165, 226, 250],
  ["floral-cherry-blossom", 192, 205, 234, 350],
  ["abstract-color-block", 206, 165, 240, 285],
  // One colour under real light: these should stay plain.
  ["neon-pink", 236, 200, 262, 262],
  ["neon-lime", 280, 200, 306, 270],
  ["dark-black-matte", 260, 210, 282, 262],
  ["glitter-holo", 258, 200, 290, 290],
  ["cateye-emerald", 160, 180, 200, 320],
];

function readBmp(path: string) {
  const b = readFileSync(path);
  const start = b.readUInt32LE(10);
  const width = b.readInt32LE(18);
  const rawHeight = b.readInt32LE(22);
  const bits = b.readUInt16LE(28);
  const height = Math.abs(rawHeight);
  const step = bits / 8;
  const stride = Math.ceil((width * step) / 4) * 4;
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = rawHeight > 0 ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const k = start + row * stride + x * step;
      rgb.set([b[k + 2], b[k + 1], b[k]], (y * width + x) * 3);
    }
  }
  return { width, height, rgb };
}

function assetDesigns(): TestDesign[] {
  let scratch = "";
  try {
    scratch = mkdtempSync(join(tmpdir(), "design-check-"));
    return PATCHES.map(([name, x0, y0, x1, y1]) => {
      const bmp = join(scratch, `${name}.bmp`);
      execFileSync("sips", ["-s", "format", "bmp", `src/assets/${name}.jpg`, "--out", bmp], { stdio: "ignore" });
      const img = readBmp(bmp);
      const k = img.width / 512;
      const [w, h] = [(x1 - x0) * k, (y1 - y0) * k];
      const front = (column: number) => (Math.sin((column * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;
      return {
        name: `photo patch: ${name}`,
        paint: (column: number, s: number): RGB => {
          const x = Math.min(img.width - 1, Math.round(x0 * k + front(column) * (w - 1)));
          const y = Math.min(img.height - 1, Math.round(y0 * k + (1 - s) * (h - 1)));
          const at = (y * img.width + x) * 3;
          return [img.rgb[at], img.rgb[at + 1], img.rgb[at + 2]];
        },
      };
    });
  } catch {
    console.warn("Skipping the shop-picture patches: `sips` is not available.");
    return [];
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function png(width: number, height: number, rgb: Uint8Array): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    let c = 0xffffffff;
    for (const v of Buffer.concat([head.subarray(4), body])) c = CRC[(c ^ v) & 0xff] ^ (c >>> 8);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Pictures side by side, each scaled to `tall` pixels high, on grey. */
function sideBySide(pictures: { width: number; height: number; at: (x: number, y: number) => number[] }[], tall: number) {
  const widths = pictures.map((p) => Math.round((p.width * tall) / p.height));
  const width = widths.reduce((a, b) => a + b + 8, 8);
  const rgb = new Uint8Array(width * (tall + 16) * 3).fill(128);
  let left = 8;
  pictures.forEach((p, i) => {
    for (let y = 0; y < tall; y++)
      for (let x = 0; x < widths[i]; x++) rgb.set(p.at(Math.floor((x * p.width) / widths[i]), Math.floor((y * p.height) / tall)), ((y + 8) * width + left + x) * 3);
    left += widths[i] + 8;
  });
  return png(width, tall + 16, rgb);
}

const fromRgba = (p: { width: number; height: number; data: ArrayLike<number> }) => ({
  width: p.width, height: p.height, at: (x: number, y: number) => [0, 1, 2].map((c) => p.data[(y * p.width + x) * 4 + c]),
});
const frontToColumn = (x: number) => (Math.asin(Math.max(-1, Math.min(1, (x * 2 - 1) * Math.sin(HALF_ARC)))) / HALF_ARC + 1) / 2;

const fixed = (v: number | undefined, digits = 1) => (v === undefined || Number.isNaN(v) ? "-" : v.toFixed(digits));
const cases: { set: string; design: TestDesign; options: PhotoOptions }[] = [];
if (only !== "held-out")
  for (const design of [...DESIGNS, ...assetDesigns()]) {
    cases.push({ set: "tuned", design, options: { outline: "squoval", tilt: 0, designReaderV2 } });
    cases.push({ set: "tuned", design, options: { outline: "almond", tilt: 0.35, designReaderV2 } });
  }
if (only !== "tuned") for (const { design, options } of HELD_OUT) cases.push({ set: "held-out", design, options: { ...options, designReaderV2 } });
if (outDir) mkdirSync(outDir, { recursive: true });
const rows: Record<string, unknown>[] = [];
for (const { set, design, options } of cases) {
  const outline = options.outline ?? "squoval";
  const run = roundTrip(design, options);
  const short = roundTrip(design, options, 1.1);
  const s = run.score;
  const motif = s.regions && s.regions.length > 1 ? s.regions.slice(1) : [];
  rows.push({
    set,
    design: design.name,
    outline,
    kind: run.texture.data.every((v, i) => v === run.texture.data[i % 4]) ? "plain" : "artwork",
    error: +fixed(s.error),
    cast: +fixed(s.cast),
    reflection: +fixed(reflectionLeft(design, options)),
    overlap: s.overlap === undefined ? undefined : +fixed(s.overlap, 2),
    upsideDown: s.upsideDown === undefined ? undefined : +fixed(s.upsideDown, 2),
    motifArea: motif.length ? +fixed(Math.min(...motif.map((r) => r.area)), 2) : undefined,
    motifMoved: motif.length ? +fixed(Math.max(...motif.map((r) => Math.hypot(...r.moved))), 3) : undefined,
    motifBend: motif.length ? +fixed(Math.max(...motif.map((r) => r.bend)), 3) : undefined,
    motifColour: motif.length ? +fixed(Math.max(...motif.map((r) => r.colour))) : undefined,
    baseColour: s.regions ? +fixed(s.regions[0].colour) : undefined,
    shortError: +fixed(short.score.error),
    keptLength: +fixed(run.kept.length, 2),
    keptWidth: +fixed(run.kept.width, 2),
  });
  if (outDir) {
    const { view } = run;
    const truth = {
      width: view.width, height: view.height,
      at: (x: number, y: number) => design.paint(frontToColumn((x + 0.5) / view.width), 1 - (y + 0.5) / view.height),
    };
    const file = `${reader}-${set}-${design.name.replace(/[^a-z0-9]+/gi, "-")}-${outline}.png`.toLowerCase();
    writeFileSync(join(outDir, file), sideBySide([fromRgba(run.shot.photo), truth, fromRgba(view), fromRgba(short.view)], 440));
  }
}
if (asJson) console.log(JSON.stringify(rows, null, 1));
else console.table(rows);
console.log(`reader: ${reader}${designReaderV2 ? " (experimental)" : ""}; front aspect of the test nail: ${FRONT_ASPECT.toFixed(2)}; "short" refits to 1.10`);
