import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistentStorage } from "./storage";
import { emptyHandSizes, HANDS } from "@/types/nails";
import type { Finger, Hand, NailFinish, NailLength, NailShape, NailSize, SizingProfile, SpareSize } from "@/types/nails";
import type { BothHandSizes, DesignChoice, NailSetConfig } from "@/types/order";

interface ConfiguratorState {
  design: DesignChoice | null;
  shape: NailShape;
  length: NailLength;
  finish: NailFinish;
  sizes: BothHandSizes;
  spares: SpareSize[];
  /** When on, choosing a size sets the same finger on both hands. */
  sameBothHands: boolean;
  setDesign: (design: DesignChoice | null) => void;
  setShape: (shape: NailShape) => void;
  setLength: (length: NailLength) => void;
  setFinish: (finish: NailFinish) => void;
  setSize: (hand: Hand, finger: Finger, size: NailSize) => void;
  setSameBothHands: (same: boolean) => void;
  applySizingProfile: (profile: SizingProfile) => void;
  loadConfig: (config: NailSetConfig) => void;
  /** Clears the design but keeps fit choices (shape, sizes) for the next set. */
  startNewSet: () => void;
}

const emptySizes = (): BothHandSizes => ({ left: emptyHandSizes(), right: emptyHandSizes() });

export const useConfigurator = create<ConfiguratorState>()(
  persist(
    (set) => ({
      design: null,
      shape: "almond",
      length: "medium",
      finish: "glossy",
      sizes: emptySizes(),
      spares: [],
      sameBothHands: true,
      setDesign: (design) => set({ design }),
      setShape: (shape) => set({ shape }),
      setLength: (length) => set({ length }),
      setFinish: (finish) => set({ finish }),
      setSize: (hand, finger, size) =>
        set((s) => {
          const hands: Hand[] = s.sameBothHands ? [...HANDS] : [hand];
          const sizes = { ...s.sizes };
          for (const h of hands) sizes[h] = { ...sizes[h], [finger]: size };
          // A manual change replaces any photo-sizer spare for that finger.
          const spares = s.spares.filter((sp) => !(sp.finger === finger && hands.includes(sp.hand)));
          return { sizes, spares };
        }),
      setSameBothHands: (sameBothHands) =>
        set((s) => (sameBothHands ? { sameBothHands, sizes: { left: { ...s.sizes.right }, right: s.sizes.right } } : { sameBothHands })),
      applySizingProfile: (profile) =>
        set({
          sizes: { left: { ...profile.left }, right: { ...profile.right } },
          spares: profile.spares,
          sameBothHands: JSON.stringify(profile.left) === JSON.stringify(profile.right),
        }),
      loadConfig: (config) =>
        set({
          design: config.design,
          shape: config.shape,
          length: config.length,
          finish: config.finish,
          sizes: config.sizes,
          spares: config.spares,
          sameBothHands: JSON.stringify(config.sizes.left) === JSON.stringify(config.sizes.right),
        }),
      startNewSet: () => set({ design: null }),
    }),
    { name: "nailedit-configurator", storage: persistentStorage, version: 1 },
  ),
);

/** Snapshot of the current configuration, or null if no design is chosen. */
export const currentConfig = (s: ConfiguratorState): NailSetConfig | null =>
  s.design
    ? { design: s.design, shape: s.shape, length: s.length, finish: s.finish, sizes: s.sizes, spares: s.spares }
    : null;
