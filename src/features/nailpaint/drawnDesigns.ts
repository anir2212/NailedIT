/**
 * Designs redrawn by hand as flat vector art, for when the source photo is too
 * small to copy from. The reindeer and red are traced and colour-matched from a
 * photo of the finished nails. The artwork has the cuticle end at the top, which is how
 * it was painted in the photo.
 */
import { loadImage } from "@/lib/image";
import type { Finger } from "@/types/nails";
import type { DesignTexture } from "./nailTryOn";
import redGlitter from "@/assets/nail-art/christmas-red-glitter.svg";
import reindeer from "@/assets/nail-art/christmas-reindeer.svg";
import tree from "@/assets/nail-art/christmas-tree.svg";

export interface DrawnDesign {
  name: string;
  /** A null finger is a spare, offered when swapping designs. */
  nails: { finger: Finger | null; art: string }[];
}

export const CHRISTMAS: DrawnDesign = {
  name: "Christmas (redrawn)",
  nails: [
    { finger: "Thumb", art: reindeer },
    { finger: "Index", art: redGlitter },
    { finger: "Middle", art: redGlitter },
    { finger: "Ring", art: redGlitter },
    { finger: "Pinky", art: redGlitter },
    { finger: null, art: tree },
  ],
};

const WIDTH = 800;
const HEIGHT = 880;

async function readArt(src: string): Promise<DesignTexture> {
  const image = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser cannot edit photos.");
  // Textures keep the tip in their first row.
  ctx.translate(WIDTH, HEIGHT);
  ctx.rotate(Math.PI);
  ctx.drawImage(image, 0, 0, WIDTH, HEIGHT);
  return {
    width: WIDTH, height: HEIGHT, data: ctx.getImageData(0, 0, WIDTH, HEIGHT).data,
    aspect: HEIGHT / WIDTH, drawn: true,
    glitter: src === redGlitter ? { grain: 0.05, density: 95, radius: 0.007, colour: [255, 125, 125] } : undefined,
  };
}

export async function readDrawnDesign(design: DrawnDesign): Promise<{ finger: Finger | null; texture: DesignTexture }[]> {
  const art = new Map<string, Promise<DesignTexture>>();
  return Promise.all(
    design.nails.map(async ({ finger, art: src }) => {
      if (!art.has(src)) art.set(src, readArt(src));
      return { finger, texture: await art.get(src)! };
    }),
  );
}
