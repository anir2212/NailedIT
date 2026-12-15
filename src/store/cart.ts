import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistentStorage } from "./storage";
import { newId } from "@/lib/order";
import type { Addons, CartItem, NailSetConfig } from "@/types/order";

interface CartState {
  items: CartItem[];
  addons: Addons;
  addItem: (config: NailSetConfig) => void;
  removeItem: (id: string) => void;
  setAddon: (key: keyof Addons, value: boolean) => void;
  clear: () => void;
}

export const useCart = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      addons: { uvCuringSet: false },
      addItem: (config) =>
        set((s) => ({ items: [...s.items, { ...config, id: newId(), addedAt: new Date().toISOString() }] })),
      removeItem: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      setAddon: (key, value) => set((s) => ({ addons: { ...s.addons, [key]: value } })),
      clear: () => set({ items: [], addons: { uvCuringSet: false } }),
    }),
    { name: "nailedit-cart", storage: persistentStorage, version: 1 },
  ),
);
