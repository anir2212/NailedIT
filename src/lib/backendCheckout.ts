import { createCheckoutSession, supabase, type CheckoutSetDraft } from "@/lib/supabase";
import type { Addons, NailSetConfig } from "@/types/order";

// Used only when the Supabase backend is configured. Uploaded designs are
// stored in the private `uploads` bucket under the user's id; the order keeps
// the storage path, never the image data itself.

const dataUrlToBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

const uploadIfDataUrl = async (userId: string, image: string): Promise<string> => {
  if (!image.startsWith("data:")) return image;
  if (!supabase) throw new Error("Backend not configured.");
  const path = `${userId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage
    .from("uploads")
    .upload(path, await dataUrlToBlob(image), { contentType: "image/jpeg" });
  if (error) throw new Error(`Could not upload your design: ${error.message}`);
  return `uploads/${path}`;
};

const needsUpload = (item: NailSetConfig) =>
  item.design.image.startsWith("data:") ||
  Object.values(item.design.perFinger ?? {}).some((src) => src?.startsWith("data:"));

export const startBackendCheckout = async (email: string, items: NailSetConfig[], addons: Addons) => {
  if (!supabase) throw new Error("Backend not configured.");
  let userId: string | null = null;
  if (items.some(needsUpload)) {
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? null;
    if (!userId) throw new Error("Please sign in (Account page) to order a set with your own uploaded design.");
  }

  const sets: CheckoutSetDraft[] = [];
  for (const item of items) {
    const { design } = item;
    const perFinger: Record<string, string> = {};
    for (const [finger, src] of Object.entries(design.perFinger ?? {})) {
      if (src) perFinger[finger] = userId ? await uploadIfDataUrl(userId, src) : src;
    }
    sets.push({
      design: {
        kind: design.type === "preset" ? "catalog" : design.image ? "upload" : "request",
        slug: design.familySlug,
        name: design.name,
        // Bundled catalog images are site URLs; uploads become storage paths.
        image: design.image && userId ? await uploadIfDataUrl(userId, design.image) : design.image || undefined,
        perFinger: Object.keys(perFinger).length ? perFinger : undefined,
      },
      shape: item.shape,
      length: item.length,
      finish: item.finish,
      sizes: item.sizes,
      spares: item.spares,
      note: design.note,
    });
  }

  const url = await createCheckoutSession({
    email,
    sets,
    addons: addons.uvCuringSet ? ["uvCuringSet"] : [],
  });
  window.location.assign(url);
};
