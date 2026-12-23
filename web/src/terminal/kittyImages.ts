import type { ImageAddon } from "@xterm/addon-image";
import type { IDisposable, Terminal } from "@xterm/xterm";
import { hideKittyPlaceholders } from "./hideKittyPlaceholders";
import { placeVirtualKittyImages } from "./kittyAddonImages";
import { attachKittyImageGuard, type KittyImageLimits } from "./kittyImageGuard";
import { attachKittyPlaceholderLayer } from "./kittyPlaceholderLayer";
import { alignKittyPlaceholders } from "./kittyPlaceholderWidth";
import { createKittyVirtualPlacements, type KittyVirtualPlacements } from "./kittyVirtualPlacements";

export type KittyImages = IDisposable & { readonly virtualPlacements: KittyVirtualPlacements };

// attachKittyImages は、addon が描く kitty の画像を、受け取る前に検査し（kittyImageGuard.ts）、addon が知らない仮想の
// 配置（U=1）を、置き場所文字の所に描く。
export function attachKittyImages(view: Terminal, addon: ImageAddon, { virtualPlacementByteLimit, ...limits }: KittyImageLimits & {
  // virtualPlacementByteLimit は、仮想の配置の画像を合わせて持てる量である。
  virtualPlacementByteLimit: number;
}): KittyImages {
  const virtualPlacements = createKittyVirtualPlacements({
    byteLimit: virtualPlacementByteLimit,
    changed: () => view.refresh(0, view.rows - 1),
    evicted: (image) => {
      addonImages.forget(image);
      guard.forget(image.id);
    },
  });
  const addonImages = placeVirtualKittyImages(addon, virtualPlacements);
  const hiddenPlaceholders = hideKittyPlaceholders(view);
  const alignedPlaceholders = alignKittyPlaceholders(view);
  const placeholderLayer = attachKittyPlaceholderLayer(view, virtualPlacements);
  const guard = attachKittyImageGuard({
    parser: view.parser,
    images: addon,
    handing: addonImages.handing,
    limits,
    // As typed input, so that an answer found again in replayed output is
    // held back like xterm.js's own answers.
    answer: (response) => view.input(response, false),
  });
  return {
    virtualPlacements,
    dispose() {
      guard.dispose();
      placeholderLayer.dispose();
      hiddenPlaceholders.dispose();
      alignedPlaceholders.dispose();
      virtualPlacements.clear();
    },
  };
}
