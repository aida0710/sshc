import type { Terminal } from "@xterm/xterm";

type DrawnTerminal = Pick<Terminal, "element" | "options" | "dimensions" | "onRender">;

// publishRowTextSize は、行の字の大きさと高さ（px）を、CSS から読めるように view の要素に置く。WebGL を使わない描画では、
// xterm.js が行を文書の字で描くので、OS のフォントサイズの拡大（ui/systemTextScale.ts）が掛かる。マスはキャンバスで測るので
// 拡大されず、拡大された字は行とマスからはみ出す。xterm.js の書いた大きさは CSS から割れないので、index.css が、ここに
// 置いた大きさを拡大率で割って行に当てる。
export function publishRowTextSize(view: DrawnTerminal): { dispose(): void } {
  let published = "";
  // 字の設定を変えたあとも、大きさを合わせたあとも、xterm.js は描き直す。
  return view.onRender(() => {
    const cellHeight = view.dimensions?.css.cell.height;
    if (view.element === undefined || cellHeight === undefined) return;
    const { fontSize } = view.options;
    const size = `${fontSize} ${cellHeight}`;
    if (size === published) return;
    published = size;
    view.element.style.setProperty("--row-font-size", `${fontSize}px`);
    view.element.style.setProperty("--row-height", `${cellHeight}px`);
    view.element.dataset.rowTextSize = "";
  });
}
