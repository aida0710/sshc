import { describe, expect, it, vi } from "vitest";
import { createKittyVirtualPlacements } from "./kittyVirtualPlacements";

// 1辺 10 の画像は、デコードすると 400 バイトになる。
const imageSide = 10;
const decodedBytes = imageSide * imageSide * 4;

function subject({ byteLimit = decodedBytes * 10 } = {}) {
  const changed = vi.fn();
  const evicted: number[] = [];
  const placements = createKittyVirtualPlacements({ byteLimit, changed, evicted: (image) => evicted.push(image.id) });
  const place = (id: number, { placementId = 0, columns = 1 } = {}) => {
    const image = { id, data: new Blob([]) };
    const bitmap = { width: imageSide, height: imageSide, close: vi.fn() } as unknown as ImageBitmap;
    placements.place({ image, bitmap, placementId, placement: { columns, rows: 1 } });
    return { image, bitmap };
  };
  return { placements, changed, evicted, place };
}

describe("仮想の配置", () => {
  it("配置の番号が合うものを使い、無ければその画像のどれかの配置を使う", () => {
    const { placements, place } = subject();
    const { image, bitmap } = place(1, { placementId: 3, columns: 30 });
    placements.place({ image, bitmap, placementId: 4, placement: { columns: 40, rows: 1 } });
    expect(placements.find(1, 4)?.placement.columns).toBe(40);
    expect(placements.find(1, 0)?.placement.columns).toBe(30);
    expect(placements.find(2, 0)).toBeUndefined();
  });

  it("上限を超えると古い画像から捨て、最後に届いた1枚は超えていても残す", () => {
    const { placements, evicted, place } = subject({ byteLimit: decodedBytes - 1 });
    const first = place(1);
    expect(evicted).toEqual([]);
    place(2);
    expect(evicted).toEqual([1]);
    expect(first.bitmap.close).toHaveBeenCalled();
    expect(placements.find(2, 0)).toBeDefined();
  });

  it("同じ番号で送り直された画像に入れ替え、前の画像と配置を捨てる", () => {
    const { placements, evicted, place } = subject();
    const first = place(1, { placementId: 3 });
    const second = place(1, { placementId: 4 });
    expect(first.bitmap.close).toHaveBeenCalled();
    expect(evicted).toEqual([]);
    expect(placements.find(1, 3)?.bitmap).toBe(second.bitmap);
    expect(placements.bitmapOf(first.image)).toBeUndefined();
    expect(placements.bitmapOf(second.image)).toBe(second.bitmap);
  });

  it("配置を1つ消しても、残りの配置があるあいだは画像を持つ", () => {
    const { placements, place } = subject();
    const { image, bitmap } = place(1, { placementId: 3 });
    placements.place({ image, bitmap, placementId: 4, placement: { columns: 1, rows: 1 } });
    placements.remove(1, 3);
    expect(placements.images()).toEqual([image]);
    placements.remove(1, undefined);
    expect(placements.isEmpty).toBe(true);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it("描かれるものが変わったときだけ知らせる", () => {
    const { placements, changed, place } = subject();
    placements.clear();
    placements.remove(1, undefined);
    expect(changed).not.toHaveBeenCalled();
    place(1);
    placements.clear();
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
