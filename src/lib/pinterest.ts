/**
 * Gets the picture behind a Pinterest link. Pinterest does not let other web
 * pages read its pins, so this runs on the server (see vite.config.ts), never
 * in the browser. It only ever contacts Pinterest's own addresses.
 */
const HEADERS = { "User-Agent": "NailTryOn/1.0", "Accept-Language": "en" };
const MAX_BYTES = 25_000_000;
const PIN = /\/pin\/(?:[^/?#]*--)?(\d+)(?:[/?#]|$)/;

/** A message that is safe and useful to show to the person who pasted the link. */
export class LinkError extends Error {}

/** The link inside whatever was pasted: sharing from the app adds words around it. */
export function findLink(pasted: string): URL | null {
  const found = pasted.match(/(?<![a-z0-9.@-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:pinterest\.[a-z.]+|pin\.it|pinimg\.com)\/[^\s"'<>]+/i)?.[0];
  if (!found) return null;
  try {
    const url = new URL(/^https?:/i.test(found) ? found : `https://${found}`);
    url.protocol = "https:";
    return /^(?:(?:[a-z0-9-]+\.)?pinterest\.(?:[a-z]{2,3}|com?\.[a-z]{2})|pin\.it|i\.pinimg\.com)$/.test(url.hostname) && !url.port && !url.username ? url : null;
  } catch {
    return null;
  }
}

export const pinId = (url: URL) => url.pathname.match(PIN)?.[1] ?? null;

/** Short links lead to the pin through a few redirects. */
async function followShortLink(from: URL, get: typeof fetch): Promise<string | null> {
  let url = from;
  for (let hop = 0; hop < 6; hop++) {
    const id = pinId(url);
    if (id) return id;
    if (url.protocol !== "https:" || url.port || !/^(?:pin\.it|(?:[a-z0-9-]+\.)?pinterest\.com)$/.test(url.hostname)) return null;
    const reply = await get(url, { headers: HEADERS, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    await reply.body?.cancel();
    const next = reply.headers.get("location");
    if (!next) return null;
    url = new URL(next, url);
  }
  return null;
}

/** The pin's own picture, biggest first. Other pictures on the page are suggestions. */
export function pinPictures(html: string): string[] {
  const tag = html.match(/<meta[^>]*property="og:image"[^>]*>/)?.[0];
  const shown = tag?.match(/content="(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  return shown ? biggest(shown) : [];
}
const biggest = (src: string) => [...new Set([src.replace(/^(https:\/\/i\.pinimg\.com)\/[^/]+\//, "$1/originals/"), src])];

export async function fetchPinPicture(pasted: string, get: typeof fetch = fetch): Promise<{ type: string; data: ArrayBuffer }> {
  const link = findLink(pasted);
  if (!link) throw new LinkError("That is not a Pinterest link. Paste the link of one pin.");
  let pictures: string[];
  if (link.hostname === "i.pinimg.com") pictures = biggest(link.href);
  else {
    const id = pinId(link) ?? (link.hostname === "pin.it" ? await followShortLink(link, get) : null);
    if (!id) throw new LinkError("That link does not lead to a single pin. Open the pin and copy its link.");
    const page = await get(`https://www.pinterest.com/pin/${id}/`, { headers: HEADERS, redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!page.ok) throw new LinkError("Pinterest did not open that pin. Try again in a minute, or save the picture and upload it.");
    pictures = pinPictures(await page.text());
    if (!pictures.length) throw new LinkError("No picture found. The pin may be private or removed.");
  }
  for (const src of pictures) {
    const reply = await get(src, { headers: HEADERS, redirect: "error", signal: AbortSignal.timeout(20_000) });
    const type = reply.headers.get("content-type") ?? "";
    if (!reply.ok || !/^image\/(?:jpeg|png|webp|gif)/.test(type) || Number(reply.headers.get("content-length") ?? 0) > MAX_BYTES) {
      await reply.body?.cancel();
      continue;
    }
    const data = await reply.arrayBuffer();
    if (data.byteLength <= MAX_BYTES) return { type, data };
  }
  throw new LinkError("Pinterest did not give that picture. Save it and upload it instead.");
}
