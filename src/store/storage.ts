import { createJSONStorage, type StateStorage } from "zustand/middleware";
import { del, get, set } from "idb-keyval";

// IndexedDB holds uploaded design images (too big for localStorage).
// Falls back to localStorage where IndexedDB is unavailable (e.g. tests).
const idbStorage: StateStorage = {
  getItem: async (name) => (await get<string>(name)) ?? null,
  setItem: (name, value) => set(name, value),
  removeItem: (name) => del(name),
};

export const persistentStorage = createJSONStorage(() =>
  typeof indexedDB === "undefined" ? localStorage : idbStorage,
);
