import type { Finger, HandSizes, NailFinish, NailLength, NailShape, SpareSize } from "./nails";

export interface DesignChoice {
  type: "preset" | "custom";
  name: string;
  /** Empty for a text-only custom request (no uploaded image yet). */
  image: string;
  /** Free-text notes for the nail artist. */
  note?: string;
  /** Catalog family slug, for preset designs. */
  familySlug?: string;
  /** Optional per-finger crops of an uploaded design. */
  perFinger?: Partial<Record<Finger, string>>;
}

export interface BothHandSizes {
  left: HandSizes;
  right: HandSizes;
}

export interface Addons {
  uvCuringSet: boolean;
}

/** One configured nail set, ready to add to the bag. */
export interface NailSetConfig {
  design: DesignChoice;
  shape: NailShape;
  length: NailLength;
  finish: NailFinish;
  sizes: BothHandSizes;
  spares: SpareSize[];
}

export interface CartItem extends NailSetConfig {
  id: string;
  addedAt: string;
}

export const ORDER_STATUSES = [
  "pending_payment",
  "paid",
  "sent_to_studio",
  "in_production",
  "proof_uploaded",
  "proof_approved",
  "changes_requested",
  "shipped",
  "delivered",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: "Awaiting payment",
  paid: "Order received",
  sent_to_studio: "Sent to nail studio",
  in_production: "Being handmade",
  proof_uploaded: "Proof photo ready – please review",
  proof_approved: "Proof approved",
  changes_requested: "Changes requested",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export interface OrderEvent {
  status: OrderStatus;
  at: string;
  note?: string;
  /** Data URL of the artist's proof photo (proof_uploaded events). */
  proofImage?: string;
  by: "customer" | "admin" | "system";
}

export interface OrderLine {
  sku: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export interface ShippingAddress {
  name: string;
  phone: string;
  line1: string;
  line2?: string;
  postalCode: string;
}

export interface Order {
  id: string;
  /** Human-friendly order number, e.g. NIT-7K3QX. */
  number: string;
  createdAt: string;
  status: OrderStatus;
  email: string;
  shipping: ShippingAddress;
  items: NailSetConfig[];
  addons: Addons;
  lines: OrderLine[];
  total: number;
  /** Weekly batch cutoff this order belongs to (ISO date, SGT). */
  batchCutoff: string;
  estimatedDelivery: { from: string; to: string };
  trackingNumber?: string;
  events: OrderEvent[];
  /** True for orders placed without a payment backend (no money taken). */
  testOrder: boolean;
}
