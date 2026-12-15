import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistentStorage } from "./storage";
import { newId } from "@/lib/order";
import type { Finger, SizingProfile } from "@/types/nails";
import type { Order, OrderEvent } from "@/types/order";

// Local-first account data. Until the Supabase backend is connected, this is
// stored only in this browser. The admin page reads the same local orders.

export interface Profile {
  name: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  postalCode: string;
  pdpaConsentAt?: string;
  marketingConsent: boolean;
}

export type SavedDesignKind = "catalog" | "upload" | "request" | "snapshot";

export interface SavedDesign {
  id: string;
  kind: SavedDesignKind;
  name: string;
  /** Image URL (bundled asset or data URL). Empty for text-only requests. */
  image: string;
  perFinger?: Partial<Record<Finger, string>>;
  note?: string;
  familySlug?: string;
  createdAt: string;
}

interface AccountState {
  profile: Profile;
  sizingProfile: SizingProfile | null;
  savedDesigns: SavedDesign[];
  orders: Order[];
  updateProfile: (patch: Partial<Profile>) => void;
  setSizingProfile: (profile: SizingProfile) => void;
  saveDesign: (design: Omit<SavedDesign, "id" | "createdAt">) => SavedDesign;
  removeDesign: (id: string) => void;
  addOrder: (order: Order) => void;
  updateOrder: (id: string, patch: Partial<Order>) => void;
  /** Appends a timeline event and moves the order to that status. */
  addOrderEvent: (id: string, event: Omit<OrderEvent, "at">) => void;
  deleteAllData: () => void;
}

const emptyProfile = (): Profile => ({
  name: "",
  email: "",
  phone: "",
  line1: "",
  line2: "",
  postalCode: "",
  marketingConsent: false,
});

export const useAccount = create<AccountState>()(
  persist(
    (set) => ({
      profile: emptyProfile(),
      sizingProfile: null,
      savedDesigns: [],
      orders: [],
      updateProfile: (patch) => set((s) => ({ profile: { ...s.profile, ...patch } })),
      setSizingProfile: (sizingProfile) => set({ sizingProfile }),
      saveDesign: (design) => {
        const saved: SavedDesign = { ...design, id: newId(), createdAt: new Date().toISOString() };
        set((s) => ({ savedDesigns: [saved, ...s.savedDesigns] }));
        return saved;
      },
      removeDesign: (id) => set((s) => ({ savedDesigns: s.savedDesigns.filter((d) => d.id !== id) })),
      addOrder: (order) => set((s) => ({ orders: [order, ...s.orders] })),
      updateOrder: (id, patch) =>
        set((s) => ({ orders: s.orders.map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
      addOrderEvent: (id, event) =>
        set((s) => ({
          orders: s.orders.map((o) =>
            o.id === id
              ? { ...o, status: event.status, events: [...o.events, { ...event, at: new Date().toISOString() }] }
              : o,
          ),
        })),
      deleteAllData: () => set({ profile: emptyProfile(), sizingProfile: null, savedDesigns: [], orders: [] }),
    }),
    { name: "nailedit-account", storage: persistentStorage, version: 1 },
  ),
);
