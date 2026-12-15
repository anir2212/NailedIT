/**
 * Camera capability + in-app browser detection. In-app browsers (Instagram,
 * Facebook, TikTok, LINE, WeChat) often block or break getUserMedia, so we send
 * users to their real browser instead.
 */

export type InAppBrowserName = "Instagram" | "Facebook" | "TikTok" | "LINE" | "WeChat";
export type Platform = "ios" | "android" | "other";

const IN_APP_PATTERNS: [InAppBrowserName, RegExp][] = [
  ["Instagram", /Instagram/i],
  ["Facebook", /FBAN|FBAV|FB_IAB|FBIOS|FB4A/i],
  ["TikTok", /musical_ly|Bytedance|TikTok|\btrill_/i],
  ["LINE", /\bLine\//i],
  ["WeChat", /MicroMessenger/i],
];

export function detectInAppBrowser(ua: string): InAppBrowserName | null {
  if (!ua) return null;
  for (const [name, re] of IN_APP_PATTERNS) if (re.test(ua)) return name;
  return null;
}

export function detectPlatform(ua: string): Platform {
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // iPadOS 13+ reports as Macintosh; touch support is checked by callers if needed.
  return "other";
}

export const isMobileUA = (ua: string) => /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

export type CameraUnavailableReason = "in-app-browser" | "insecure-context" | "no-getusermedia" | null;

export interface CameraSupport {
  inAppBrowser: InAppBrowserName | null;
  platform: Platform;
  secureContext: boolean;
  hasGetUserMedia: boolean;
  canUseCamera: boolean;
  reason: CameraUnavailableReason;
}

export interface CameraEnv {
  userAgent?: string;
  isSecureContext?: boolean;
  hasGetUserMedia?: boolean;
}

export function getCameraSupport(env: CameraEnv = {}): CameraSupport {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const ua = env.userAgent ?? nav?.userAgent ?? "";
  const secureContext = env.isSecureContext ?? (typeof window !== "undefined" ? window.isSecureContext !== false : false);
  const hasGetUserMedia = env.hasGetUserMedia ?? typeof nav?.mediaDevices?.getUserMedia === "function";
  const inAppBrowser = detectInAppBrowser(ua);
  let reason: CameraUnavailableReason = null;
  if (inAppBrowser) reason = "in-app-browser";
  else if (!secureContext) reason = "insecure-context";
  else if (!hasGetUserMedia) reason = "no-getusermedia";
  return {
    inAppBrowser,
    platform: detectPlatform(ua),
    secureContext,
    hasGetUserMedia,
    canUseCamera: reason === null,
    reason,
  };
}

export type CameraErrorKind = "denied" | "not-found" | "in-use" | "insecure" | "unknown";

/** Map a getUserMedia rejection to a user-facing category. */
export function classifyCameraError(err: unknown): CameraErrorKind {
  const name = (err as { name?: string } | null)?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "not-found";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "in-use";
    case "SecurityError":
      return "insecure";
    default:
      return "unknown";
  }
}

/** Android: an intent:// URL that opens the page in Chrome (falls back to the plain URL). */
export function androidIntentUrl(url: string): string {
  const u = new URL(url);
  const scheme = u.protocol.replace(":", "");
  const rest = `${u.host}${u.pathname}${u.search}${u.hash}`;
  return `intent://${rest}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

/** iOS 17+: URL scheme that asks iOS to open the link in Safari (not honoured by every app). */
export function iosSafariUrl(url: string): string | null {
  return /^https?:\/\//i.test(url) ? `x-safari-${url}` : null;
}

export function iosOpenInBrowserInstructions(app?: InAppBrowserName | null): string {
  const where = app ? `${app}'s` : "this app's";
  return `Tap the ••• or share button in ${where} browser, then choose "Open in Safari" (or "Open in browser").`;
}

export interface OpenInBrowserHelp {
  platform: Platform;
  /** Link to try first (intent:// on Android, x-safari- on iOS), if any. */
  url: string | null;
  instructions: string;
}

export function getOpenInBrowserHelp(pageUrl: string, ua: string): OpenInBrowserHelp {
  const platform = detectPlatform(ua);
  const app = detectInAppBrowser(ua);
  if (platform === "android") {
    let url: string | null = null;
    try {
      url = androidIntentUrl(pageUrl);
    } catch {
      url = null;
    }
    return {
      platform,
      url,
      instructions: `Tap "Open in Chrome" below, or use the ⋮ menu in ${app ?? "this app"} and pick "Open in browser".`,
    };
  }
  if (platform === "ios") {
    return { platform, url: iosSafariUrl(pageUrl), instructions: iosOpenInBrowserInstructions(app) };
  }
  return {
    platform,
    url: null,
    instructions: "Copy this page's link and open it in Chrome, Safari, Edge or Firefox.",
  };
}
