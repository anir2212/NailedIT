// Client-side image helpers. Uploaded designs are downscaled to JPEG data URLs
// so they can be saved in the browser (IndexedDB) and survive a refresh.

export interface PixelArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read that image."));
    img.src = src;
  });

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => canvas.toDataURL("image/jpeg", quality);

/** Read an image file and downscale it so its longest side is at most `maxDim`. */
export const fileToDataUrl = async (file: File, maxDim = 1400, quality = 0.85): Promise<string> => {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not supported in this browser.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return toJpeg(canvas, quality);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** Crop `area` (in source pixels) out of `src`, downscaled to at most `maxDim`. */
export const cropToDataUrl = async (src: string, area: PixelArea, maxDim = 800, quality = 0.88): Promise<string> => {
  const img = await loadImage(src);
  const scale = Math.min(1, maxDim / Math.max(area.width, area.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not supported in this browser.");
  ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return toJpeg(canvas, quality);
};
