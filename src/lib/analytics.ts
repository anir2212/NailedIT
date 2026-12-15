// Funnel analytics. Sends events to PostHog (free tier) only when
// VITE_POSTHOG_KEY is set; otherwise every call is a no-op. Never send
// photos, measurements tied to a person, or address details.

type Props = Record<string, string | number | boolean | undefined>;

const key = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const host = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? "https://us.i.posthog.com";

let distinctId: string | null = null;
const getDistinctId = () => {
  if (distinctId) return distinctId;
  try {
    distinctId = localStorage.getItem("nailedit-anon-id");
    if (!distinctId) {
      distinctId = crypto.randomUUID();
      localStorage.setItem("nailedit-anon-id", distinctId);
    }
  } catch {
    distinctId = crypto.randomUUID();
  }
  return distinctId;
};

/** Funnel events: design_selected, tryon_started, size_completed, added_to_bag, checkout_started, order_placed. */
export const track = (event: string, properties: Props = {}) => {
  if (!key || typeof window === "undefined") return;
  const body = JSON.stringify({
    api_key: key,
    event,
    distinct_id: getDistinctId(),
    properties: { ...properties, $current_url: window.location.href },
  });
  // PostHog's public capture endpoint; fire-and-forget.
  void fetch(`${host.replace(/\/$/, "")}/capture/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => undefined);
};
