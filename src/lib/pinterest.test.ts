import { describe, expect, it } from "vitest";
import { fetchPinPicture, findLink, pinId, pinPictures } from "./pinterest";

// The test browser lacks this; real servers have it.
AbortSignal.timeout ??= () => new AbortController().signal;

const page = '<meta content="https://i.pinimg.com/736x/39/a0/7d/abc.jpg" data-app="true" name="og:image" property="og:image"/>';
const site = (replies: Record<string, () => Response>) => {
  const asked: string[] = [];
  const get = (async (url: string | URL) => {
    asked.push(String(url));
    return replies[String(url)]?.() ?? new Response("", { status: 404 });
  }) as typeof fetch;
  return { asked, get };
};
const jpeg = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });

describe("Pinterest links", () => {
  it("finds the pin in the ways people paste it", () => {
    for (const text of ["https://www.pinterest.com/pin/123/", "in.pinterest.com/pin/lilac-nails--123/?x=1", "Look! https://www.pinterest.co.uk/pin/123 nice", "https://pinterest.com/pin/123/sent/?sender=9"]) expect(pinId(findLink(text)!)).toBe("123");
  });
  it("refuses every other address", () => {
    for (const text of ["", "hello", "https://example.com/pin/1/", "http://127.0.0.1:8767/pin/1", "https://pinterest.com.evil.example/pin/1", "https://pinterest.com:81/pin/1", "https://evilpinterest.com/pin/1", "https://a@pinterest.com/pin/1"]) expect(findLink(text), text).toBeNull();
  });
  it("takes the original size, and the smaller one if that is missing", async () => {
    const [full, small] = pinPictures(page);
    expect(full).toBe("https://i.pinimg.com/originals/39/a0/7d/abc.jpg");
    const { asked, get } = site({ "https://www.pinterest.com/pin/123/": () => new Response(page), [small]: jpeg });
    expect((await fetchPinPicture("https://pinterest.com/pin/123", get)).data.byteLength).toBe(3);
    expect(asked).toEqual(["https://www.pinterest.com/pin/123/", full, small]);
  });
  it("follows a short link, but never away from Pinterest", async () => {
    const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
    const good = site({ "https://pin.it/a": to("https://api.pinterest.com/short/a"), "https://api.pinterest.com/short/a": to("https://www.pinterest.com/pin/123/sent/"), "https://www.pinterest.com/pin/123/": () => new Response(page), "https://i.pinimg.com/originals/39/a0/7d/abc.jpg": jpeg });
    expect((await fetchPinPicture("https://pin.it/a", good.get)).type).toBe("image/jpeg");
    const bad = site({ "https://pin.it/a": to("http://127.0.0.1:8767/") });
    await expect(fetchPinPicture("https://pin.it/a", bad.get)).rejects.toThrow("single pin");
    expect(bad.asked).toEqual(["https://pin.it/a"]);
  });
  it("says so when a pin has no picture", async () => {
    const { get } = site({ "https://www.pinterest.com/pin/1/": () => new Response("<html></html>") });
    await expect(fetchPinPicture("https://pinterest.com/pin/1", get)).rejects.toThrow("private or removed");
  });
});
