import { ImageAddon } from "@xterm/addon-image";
import type { Terminal } from "@xterm/xterm";
import { maxKittyControlLength } from "./kittyImageGuard";
import { attachKittyImages } from "./kittyImages";

// Every open terminal keeps its own image store and several sessions can be
// open at once, on a phone too, so each store is far below the addon's 128 MB.
// The addon counts in MB (10^6 bytes) of decoded pixels.
const imageStorageLimitMB = 32;
// Images sent only to be stored (a=t) get the same room as the displayed ones.
const storedOnlyByteLimit = imageStorageLimitMB * 1_000_000;
// 置き場所文字の所に描く kitty の画像（U=1）は addon の枠の外で持つので、同じだけの枠を別に取る。
const virtualPlacementByteLimit = imageStorageLimitMB * 1_000_000;
// The addon's default: 4096 × 4096 pixels, 64 MiB once decoded to RGBA.
const imagePixelLimit = 4096 * 4096;
// xterm hands an APC handler registered through its public API at most this
// many characters of one sequence and skips the handler for longer ones.
const xtermApcPayloadLimit = 10_000_000;
// The kitty image guard must see every image the addon accepts, so the base64
// of one image (4 characters per 3 bytes) must fit in what xterm hands over
// after the control data and its ";".
const kittyImageByteLimit = Math.floor((xtermApcPayloadLimit - maxKittyControlLength - 1) / 4) * 3;

// attachInlineImages draws SIXEL (DCS), iTerm2 inline images (OSC 1337 File=)
// and kitty graphics (APC G, which Claude Code uses) in the terminal, and
// answers the kitty graphics query programs send to detect support. The SIXEL
// decoder is WebAssembly, which is why the engine's CSP allows
// 'wasm-unsafe-eval'.
export function attachInlineImages(view: Terminal): { dispose(): void } {
  const addon = new ImageAddon({
    storageLimit: imageStorageLimitMB,
    pixelLimit: imagePixelLimit,
    kittySizeLimit: kittyImageByteLimit,
  });
  view.loadAddon(addon);
  const kittyImages = attachKittyImages(view, addon, {
    pixelLimit: imagePixelLimit,
    imageByteLimit: kittyImageByteLimit,
    storedOnlyByteLimit,
    virtualPlacementByteLimit,
  });
  return {
    dispose() {
      kittyImages.dispose();
      addon.dispose();
    },
  };
}
