import { maxStoredKittyImages } from "./kittyStoredImages";

// kittyVirtualPlacements は、置き場所文字の所に描く画像（仮想の配置、U=1）を持つ。画像は、置き場所文字がどこにも無い
// あいだも、プログラムが消すまで残る。

// ReceivedKittyImage は、@xterm/addon-image が受け取った画像である。data は送られてきたままのデータ。
export type ReceivedKittyImage = { readonly id: number; readonly data: Blob };

// VirtualPlacement は、画像を収める枠のマスの数である。省かれていれば、画像の大きさから決まる。
export type VirtualPlacement = { columns: number | undefined; rows: number | undefined };

export type PlacedKittyImage = { bitmap: ImageBitmap; placement: VirtualPlacement };

type ImageEntry = { image: ReceivedKittyImage; bitmap: ImageBitmap; placements: Map<number, VirtualPlacement> };

const bytesPerPixel = 4;

function entryBytes({ image, bitmap }: ImageEntry): number {
  return bitmap.width * bitmap.height * bytesPerPixel + image.data.size;
}

export type KittyVirtualPlacements = {
  readonly isEmpty: boolean;
  // bitmapOf は、その画像をもうデコードしてあれば返す。同じ番号でも、送り直された画像には返さない。
  bitmapOf(image: ReceivedKittyImage): ImageBitmap | undefined;
  place(placed: { image: ReceivedKittyImage; bitmap: ImageBitmap; placementId: number; placement: VirtualPlacement }): void;
  // find は、置き場所文字が指す配置を返す。配置の番号が無いか、その番号の配置が無ければ、画像のどれかの配置を使う。
  find(imageId: number, placementId: number): PlacedKittyImage | undefined;
  // remove は、配置を1つ消す。placementId が無ければ、画像の配置をすべて消す。
  remove(imageId: number, placementId: number | undefined): void;
  clear(): void;
  // images は、配置が残っている画像である。
  images(): ReceivedKittyImage[];
};

export function createKittyVirtualPlacements({ byteLimit, changed, evicted }: {
  // byteLimit は、持つ画像の合計の上限である（デコードした画素と、送られてきたデータ）。1枚で超える画像も、最後に
  // 届いた1枚なら持つ。
  byteLimit: number;
  // changed は、描かれるものが変わったときに呼ばれる。
  changed: () => void;
  // evicted は、上限を超えたので古い画像を捨てたときに呼ばれる。
  evicted: (image: ReceivedKittyImage) => void;
}): KittyVirtualPlacements {
  // 古い順に並ぶ。
  const entries = new Map<number, ImageEntry>();

  const drop = (entry: ImageEntry) => {
    entries.delete(entry.image.id);
    entry.bitmap.close();
  };

  const evictOldest = () => {
    let bytes = 0;
    for (const entry of entries.values()) bytes += entryBytes(entry);
    for (const entry of [...entries.values()].slice(0, -1)) {
      if (bytes <= byteLimit && entries.size <= maxStoredKittyImages) return;
      bytes -= entryBytes(entry);
      drop(entry);
      evicted(entry.image);
    }
  };

  return {
    get isEmpty() {
      return entries.size === 0;
    },
    bitmapOf(image) {
      const entry = entries.get(image.id);
      return entry?.image === image ? entry.bitmap : undefined;
    },
    place({ image, bitmap, placementId, placement }) {
      const existing = entries.get(image.id);
      if (existing?.image === image) {
        existing.placements.set(placementId, placement);
      } else {
        if (existing !== undefined) drop(existing);
        entries.set(image.id, { image, bitmap, placements: new Map([[placementId, placement]]) });
        evictOldest();
      }
      changed();
    },
    find(imageId, placementId) {
      const entry = entries.get(imageId);
      if (entry === undefined) return undefined;
      const placement = entry.placements.get(placementId) ?? entry.placements.values().next().value!;
      return { bitmap: entry.bitmap, placement };
    },
    remove(imageId, placementId) {
      const entry = entries.get(imageId);
      if (entry === undefined) return;
      if (placementId === undefined) entry.placements.clear();
      else entry.placements.delete(placementId);
      if (entry.placements.size === 0) drop(entry);
      changed();
    },
    clear() {
      if (entries.size === 0) return;
      for (const entry of [...entries.values()]) drop(entry);
      changed();
    },
    images: () => [...entries.values()].map((entry) => entry.image),
  };
}
