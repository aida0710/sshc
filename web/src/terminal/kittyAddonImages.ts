import type { ImageAddon } from "@xterm/addon-image";
import type { KittyCommand } from "./kittyCommand";
import type { KittyVirtualPlacements, ReceivedKittyImage } from "./kittyVirtualPlacements";

// @xterm/addon-image（0.10.0-beta.331）の内部のうち、ここが触るところ。addon は、kitty の画像を受け取ってデコードする
// が、仮想の配置（U=1）を知らず、どの画像もカーソルの位置に描く。受け取り、上限、プログラムへの返事は addon に任せ、
// 描く所だけを引き取る。addon がこの名前を無くすと、inlineImages.test.ts が落ちる。
type AddonKittyStorage = {
  _images: Map<number, ReceivedKittyImage>;
  deleteAll(): void;
  deleteById(id: number): void;
  reset(): void;
};
type AddonKittyHandler = {
  _kittyStorage: AddonKittyStorage;
  _createBitmap(image: ReceivedKittyImage): Promise<ImageBitmap>;
  _displayImage(image: ReceivedKittyImage, command: unknown): Promise<boolean>;
};
type AddonInternals = { _handlers: Map<string, unknown> };

export type KittyAddonImages = {
  // handing は、次に addon が扱う命令を知らせる。addon は U を読まないので、描くときに要る。
  handing(command: KittyCommand): void;
  // forget は、addon が持つ画像を捨てさせる。
  forget(image: ReceivedKittyImage): void;
};

// placeVirtualKittyImages は、addon が描こうとした画像のうち仮想の配置のものを placements に置く。addon が画像を
// 消すときは、仮想の配置も仕様のとおりに消す。
export function placeVirtualKittyImages(addon: ImageAddon, placements: KittyVirtualPlacements): KittyAddonImages {
  const handler = (addon as unknown as AddonInternals)._handlers.get("kitty") as AddonKittyHandler;
  const storage = handler._kittyStorage;
  const { deleteAll, deleteById, reset } = storage;
  const displayImage = handler._displayImage;
  let handed: KittyCommand | undefined;

  const placeVirtually = async (image: ReceivedKittyImage, command: KittyCommand): Promise<boolean> => {
    try {
      const bitmap = placements.bitmapOf(image) ?? await handler._createBitmap(image);
      const { columns, rows } = command;
      placements.place({ image, bitmap, placementId: command.placement ?? 0, placement: { columns, rows } });
      return true;
    } catch {
      return false;
    }
  };
  handler._displayImage = (image, command) => {
    if (handed?.virtual === true) return placeVirtually(image, handed);
    return displayImage.call(handler, image, command);
  };

  // addon は、描いた場所を消す命令でも画像のデータを捨てる。仮想の配置が残る画像は、プログラムが送り直さずに
  // 置き直せるように戻す。
  const keepPlacedImages = () => {
    for (const image of placements.images()) storage._images.set(image.id, image);
  };
  storage.deleteAll = () => {
    deleteAll.call(storage);
    keepPlacedImages();
  };
  storage.deleteById = (id) => {
    placements.remove(id, handed?.placement);
    deleteById.call(storage, id);
    keepPlacedImages();
  };
  storage.reset = () => {
    placements.clear();
    reset.call(storage);
  };

  return {
    handing(command) {
      handed = command;
    },
    forget(image) {
      if (storage._images.get(image.id) === image) deleteById.call(storage, image.id);
    },
  };
}
