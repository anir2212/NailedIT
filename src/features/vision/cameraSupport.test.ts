import { describe, it, expect } from "vitest";
import {
  androidIntentUrl,
  classifyCameraError,
  detectInAppBrowser,
  detectPlatform,
  getCameraSupport,
  getOpenInBrowserHelp,
  iosSafariUrl,
} from "./cameraSupport";

const UA = {
  iosSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  desktopChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  instagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0 (iPhone15,2; iOS 17_4; en_SG)",
  facebookIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0.0.0;FBBV/1;FBDV/iPhone15,2]",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.0;]",
  tiktok:
    "Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 musical_ly_2023405030 JsSdk/1.0 BytedanceWebview/d8a21c6",
  line: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.5.0",
  wechat:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/en",
};

describe("detectInAppBrowser", () => {
  it("detects common in-app browsers", () => {
    expect(detectInAppBrowser(UA.instagram)).toBe("Instagram");
    expect(detectInAppBrowser(UA.facebookIOS)).toBe("Facebook");
    expect(detectInAppBrowser(UA.facebookAndroid)).toBe("Facebook");
    expect(detectInAppBrowser(UA.tiktok)).toBe("TikTok");
    expect(detectInAppBrowser(UA.line)).toBe("LINE");
    expect(detectInAppBrowser(UA.wechat)).toBe("WeChat");
  });

  it("does not flag regular browsers", () => {
    expect(detectInAppBrowser(UA.iosSafari)).toBeNull();
    expect(detectInAppBrowser(UA.androidChrome)).toBeNull();
    expect(detectInAppBrowser(UA.desktopChrome)).toBeNull();
    expect(detectInAppBrowser("")).toBeNull();
  });
});

describe("detectPlatform", () => {
  it("detects iOS, Android and other", () => {
    expect(detectPlatform(UA.iosSafari)).toBe("ios");
    expect(detectPlatform(UA.androidChrome)).toBe("android");
    expect(detectPlatform(UA.desktopChrome)).toBe("other");
  });
});

describe("getCameraSupport", () => {
  it("allows camera in a secure regular browser", () => {
    const s = getCameraSupport({ userAgent: UA.iosSafari, isSecureContext: true, hasGetUserMedia: true });
    expect(s.canUseCamera).toBe(true);
    expect(s.reason).toBeNull();
  });
  it("blocks in-app browsers first", () => {
    const s = getCameraSupport({ userAgent: UA.instagram, isSecureContext: true, hasGetUserMedia: true });
    expect(s.canUseCamera).toBe(false);
    expect(s.reason).toBe("in-app-browser");
    expect(s.inAppBrowser).toBe("Instagram");
  });
  it("requires a secure context and getUserMedia", () => {
    expect(getCameraSupport({ userAgent: UA.androidChrome, isSecureContext: false, hasGetUserMedia: true }).reason).toBe(
      "insecure-context",
    );
    expect(getCameraSupport({ userAgent: UA.androidChrome, isSecureContext: true, hasGetUserMedia: false }).reason).toBe(
      "no-getusermedia",
    );
  });
});

describe("classifyCameraError", () => {
  it("maps DOMException names", () => {
    expect(classifyCameraError({ name: "NotAllowedError" })).toBe("denied");
    expect(classifyCameraError({ name: "NotFoundError" })).toBe("not-found");
    expect(classifyCameraError({ name: "NotReadableError" })).toBe("in-use");
    expect(classifyCameraError(new Error("x"))).toBe("unknown");
    expect(classifyCameraError(null)).toBe("unknown");
  });
});

describe("open in browser helpers", () => {
  const url = "https://nailedit.sg/try-on?design=3#live";
  it("builds an Android Chrome intent URL", () => {
    const intent = androidIntentUrl(url);
    expect(intent.startsWith("intent://nailedit.sg/try-on?design=3#live#Intent;")).toBe(true);
    expect(intent).toContain("scheme=https");
    expect(intent).toContain("package=com.android.chrome");
    expect(intent).toContain(`S.browser_fallback_url=${encodeURIComponent(url)}`);
    expect(intent.endsWith(";end")).toBe(true);
  });
  it("builds iOS help", () => {
    expect(iosSafariUrl(url)).toBe(`x-safari-${url}`);
    const help = getOpenInBrowserHelp(url, UA.instagram);
    expect(help.platform).toBe("ios");
    expect(help.instructions).toMatch(/Safari/);
    expect(help.instructions).toMatch(/Instagram/);
  });
  it("gives Android help with an intent link", () => {
    const help = getOpenInBrowserHelp(url, UA.tiktok);
    expect(help.platform).toBe("android");
    expect(help.url).toMatch(/^intent:\/\//);
  });
});
