// Delivery estimate for the weekly production batch.
//
// Orders close every Sunday 23:59 Singapore time. The Vietnam studio makes the
// batch Monday–Thursday, it ships to Singapore on Friday, and we repack and
// deliver locally. Placeholder offsets until real supplier and courier times
// are measured in Milestone 2.

const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Days after the cutoff Sunday that delivery starts / ends. */
export const DELIVERY_WINDOW_DAYS = { from: 9, to: 12 } as const;

/** Calendar date (YYYY-MM-DD) in Singapore time. */
const sgtDate = (instant: Date): string => new Date(instant.getTime() + SGT_OFFSET_MS).toISOString().slice(0, 10);

const addDays = (isoDate: string, days: number): string => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return new Date(d.getTime() + days * DAY_MS).toISOString().slice(0, 10);
};

/** The Sunday (SGT) whose 23:59 cutoff this order makes. */
export const batchCutoffDate = (now: Date = new Date()): string => {
  const today = sgtDate(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(today, (7 - weekday) % 7);
};

export const estimateDelivery = (now: Date = new Date()) => {
  const cutoff = batchCutoffDate(now);
  return {
    cutoff,
    from: addDays(cutoff, DELIVERY_WINDOW_DAYS.from),
    to: addDays(cutoff, DELIVERY_WINDOW_DAYS.to),
  };
};

/** "Tue 22 Dec" style label for an ISO date. */
export const formatShortDate = (isoDate: string): string =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-SG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export const formatDeliveryRange = (range: { from: string; to: string }): string =>
  `${formatShortDate(range.from)} – ${formatShortDate(range.to)}`;
