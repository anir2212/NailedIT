// Placeholder launch pricing in SGD (see docs/IMPLEMENTATION_PLAN.md).
// Replace with validated prices after supplier quotes in Milestone 2.
export const PRICES = {
  preset: 48,
  custom: 58,
  uvCuringSet: 19.9,
} as const;

export const formatSGD = (amount: number) => `S$${amount.toFixed(2)}`;
