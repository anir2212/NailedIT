import { PRICES } from "@/data/pricing";
import { FINGERS, HANDS } from "@/types/nails";
import type { Addons, BothHandSizes, DesignChoice, NailSetConfig, OrderLine } from "@/types/order";

export const setPrice = (design: DesignChoice) => (design.type === "custom" ? PRICES.custom : PRICES.preset);

/** Fingers still missing a size, labelled like "Left Thumb". */
export const missingSizes = (sizes: BothHandSizes): string[] =>
  HANDS.flatMap((hand) =>
    FINGERS.filter((finger) => !sizes[hand][finger]).map(
      (finger) => `${hand === "left" ? "Left" : "Right"} ${finger}`,
    ),
  );

export const buildOrderLines = (items: NailSetConfig[], addons: Addons): OrderLine[] => {
  const lines: OrderLine[] = items.map((item) => ({
    sku: item.design.type === "custom" ? "set-custom" : "set-preset",
    name: item.design.name,
    unitPrice: setPrice(item.design),
    quantity: 1,
  }));
  if (addons.uvCuringSet) {
    lines.push({ sku: "uv-curing-set", name: "UV Curing Set", unitPrice: PRICES.uvCuringSet, quantity: 1 });
  }
  return lines;
};

export const linesTotal = (lines: OrderLine[]) =>
  Math.round(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0) * 100) / 100;

const ORDER_NUMBER_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export const newOrderNumber = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return `NIT-${Array.from(bytes, (b) => ORDER_NUMBER_ALPHABET[b % ORDER_NUMBER_ALPHABET.length]).join("")}`;
};

export const newId = () => crypto.randomUUID();

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace("-", " ");

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
