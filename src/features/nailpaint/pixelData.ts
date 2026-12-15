/** Every pixel a try-on touched, before and after, for measuring how it looks. */
import type { PixelBuffer } from "./curvedPlacement";
import { rgbToLab } from "./geometry";
import { rowAt, toLocal, toPhoto, type NailFit, type NailMask } from "./nailSurface";

export interface MeasuredNail {
  name: string;
  mask: NailMask;
  fit: NailFit;
}

export interface Look {
  name: string;
  image: PixelBuffer;
}

const round = (v: number, places = 2) => Number(v.toFixed(places));
const middleOf = (v: number[]) => {
  if (!v.length) return null;
  const sorted = [...v].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

/** Splits the CSV into chunks, because one string for a large photo can get too long. */
export function measurePixels(photo: PixelBuffer, nails: MeasuredNail[], looks: Look[]) {
  const { width, height, data } = photo;
  const centres = nails.map(({ fit }) => toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2));
  const columns = ["x", "y", "nail", "part", "along", "across", ...["photo", ...looks.map((l) => l.name)].flatMap((n) => ["r", "g", "b", "L", "a", "b_lab"].map((c) => `${n}_${c}`)), ...looks.map((l) => `${l.name}_difference`)];
  const chunks = [`${columns.join(",")}\n`];
  let lines: string[] = [];
  const found = nails.map(() => ({ nail: 0, outside: 0, photo: [] as number[][], looks: looks.map(() => [] as { lab: number[]; across: number; off: number }[]) }));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      const changed = looks.some(({ image }) => [0, 1, 2].some((c) => image.data[k * 4 + c] !== data[k * 4 + c]));
      let owner = nails.findIndex(({ mask: m }) => x >= m.x0 && y >= m.y0 && x < m.x0 + m.w && y < m.y0 + m.h && m.data[(y - m.y0) * m.w + x - m.x0] >= 0.5);
      const onNail = owner >= 0;
      if (!onNail && !changed) continue;
      if (!onNail) {
        const far = centres.map((c, i) => Math.hypot(c.x - x, c.y - y) / nails[i].fit.length);
        owner = far.indexOf(Math.min(...far));
      }
      const { fit } = nails[owner];
      const p = toLocal(fit, { x, y });
      const along = p.y / fit.length;
      const row = rowAt(fit.rows, Math.min(1, Math.max(0, along)));
      const across = (p.x - row.left) / Math.max(1, row.right - row.left);
      const rgb = (d: ArrayLike<number>) => [d[k * 4], d[k * 4 + 1], d[k * 4 + 2]];
      const colours = [rgb(data), ...looks.map((l) => rgb(l.image.data))];
      const labs = colours.map(([r, g, b]) => rgbToLab(r, g, b));
      const off = labs.slice(1).map((l) => Math.hypot(l[0] - labs[0][0], l[1] - labs[0][1], l[2] - labs[0][2]));
      lines.push([x, y, nails[owner].name, onNail ? "nail" : "outside", round(along, 3), round(across, 3), ...colours.flatMap((c, i) => [...c, ...labs[i].map((v) => round(v))]), ...off.map((v) => round(v))].join(","));
      if (lines.length === 20000) {
        chunks.push(`${lines.join("\n")}\n`);
        lines = [];
      }
      const sum = found[owner];
      if (!onNail) sum.outside++;
      else {
        sum.nail++;
        sum.photo.push([...labs[0], across]);
        off.forEach((v, i) => sum.looks[i].push({ lab: labs[i + 1], across, off: v }));
      }
    }
  if (lines.length) chunks.push(`${lines.join("\n")}\n`);

  const describe = (of: { lab: number[]; across: number }[]) => {
    const centre = of.filter((q) => q.across > 0.25 && q.across < 0.75);
    const rim = of.filter((q) => (q.across > 0.04 && q.across < 0.12) || (q.across > 0.88 && q.across < 0.96));
    const usual = middleOf(centre.map((q) => q.lab[0])) ?? 0;
    const light = of.map((q) => q.lab[0]).sort((a, b) => a - b);
    const edge = middleOf(rim.map((q) => q.lab[0]));
    return {
      colour_lab: [0, 1, 2].map((c) => round(middleOf(centre.map((q) => q.lab[c])) ?? 0)),
      edge_minus_middle: edge === null ? null : round(edge - usual),
      brightest: round(light[Math.floor(light.length * 0.995)] ?? 0),
      shine_share: round(light.filter((l) => l > usual + 15).length / Math.max(1, light.length), 4),
    };
  };
  const summary = nails.map(({ name, fit }, i) => ({
    nail: name,
    width_px: round(fit.right - fit.left, 1),
    length_px: round(fit.length, 1),
    direction_degrees: round((Math.atan2(fit.u.y, fit.u.x) * 180) / Math.PI, 1),
    pixels_on_nail: found[i].nail,
    pixels_changed_outside: found[i].outside,
    photo: describe(found[i].photo.map(([l, a, b, across]) => ({ lab: [l, a, b], across }))),
    ...Object.fromEntries(looks.map((l, j) => [l.name, { ...describe(found[i].looks[j]), average_difference: round(found[i].looks[j].reduce((sum, q) => sum + q.off, 0) / Math.max(1, found[i].nail)) }])),
  }));
  return { csv: new Blob(chunks, { type: "text/csv" }), summary };
}

export const GUIDE = `What is in this export

photo.png      the hand photo, as the try-on used it
realistic.png  the design worn, with the "Realistic" look
new.png        the design worn, with the "New" look
previous.png   the design worn, with the "Previous" look
pixels.csv     one row for every pixel on a nail, and every other pixel that changed
summary.json   the settings used, and measurements for each nail

Columns in pixels.csv
x, y           position in the pictures, from the top left corner
nail           which finger
part           "nail" = on your own nail; "outside" = changed around it (longer tip, shadow)
along          0 at the cuticle, 1 at your own nail's tip, above 1 past it
across         0 at one side of the nail, 1 at the other
*_r *_g *_b    colour, 0 to 255
*_L            lightness, 0 black to 100 white
*_a *_b_lab    green to red, and blue to yellow
*_difference   how far that pixel is from the photo; about 2 is just visible

In summary.json
edge_minus_middle   lightness at the sides minus the middle; negative = darker edges
brightest           lightness of the brightest spots
shine_share         share of the nail clearly brighter than its middle
`;
