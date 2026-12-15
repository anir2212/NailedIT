/** A small zip writer, enough to hand someone a few files in one download. */
export interface ZipEntry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data: Uint8Array) => {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Null where the browser cannot compress; the file is then stored as it is. */
async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

export async function zip(entries: ZipEntry[], when = new Date()): Promise<Blob> {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const index: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const { name, data } of entries) {
    const packed = /\.(png|jpe?g)$/i.test(name) ? null : await deflate(data);
    const body = packed && packed.length < data.length ? packed : data;
    const title = new TextEncoder().encode(name);
    // The fields both headers share, from "version needed" to the name's length.
    const shared = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0x800], [4, body === data ? 0 : 8], [6, time], [8, date], [22, title.length]].forEach(([o, v]) => shared.setUint16(o, v, true));
    [[10, crc32(data)], [14, body.length], [18, data.length]].forEach(([o, v]) => shared.setUint32(o, v, true));
    const common = new Uint8Array(shared.buffer);
    const local = new Uint8Array(30 + title.length);
    local.set([0x50, 0x4b, 3, 4]);
    local.set(common, 4);
    local.set(title, 30);
    const central = new Uint8Array(46 + title.length);
    central.set([0x50, 0x4b, 1, 2, 20, 0]);
    central.set(common, 6);
    new DataView(central.buffer).setUint32(42, at, true);
    central.set(title, 46);
    parts.push(local, body);
    index.push(central);
    at += local.length + body.length;
  }
  const size = index.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...index, new Uint8Array(end.buffer)], { type: "application/zip" });
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Phones can take a while to pick the download up.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
