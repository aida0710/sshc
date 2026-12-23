import type { IDisposable, Terminal } from "@xterm/xterm";
import type { KittyVirtualPlacements } from "./kittyVirtualPlacements";
import { placeholderDrawings, type PlaceholderDrawing, type Size } from "./kittyPlaceholderDrawings";
import { placeholderRuns, type PlaceholderRun } from "./kittyPlaceholderRuns";
import { terminalScreen } from "./metrics";

function draw(context: CanvasRenderingContext2D, drawings: readonly PlaceholderDrawing[]) {
  context.imageSmoothingQuality = "high";
  for (const { bitmap, destination, cells } of drawings) {
    context.save();
    context.beginPath();
    for (const { x, y, width, height } of cells) context.rect(x, y, width, height);
    context.clip();
    context.drawImage(bitmap, destination.x, destination.y, destination.width, destination.height);
    context.restore();
  }
}

// attachKittyPlaceholderLayer は、画面に出ている置き場所文字の所に画像を描く。文字は xterm.js がふつうの文字として
// 動かすので、画面が描かれるたびに、描かれた行の文字を読み直すだけで、画像がスクロールや書き直しに付いてくる。
// xterm.js の画面の上に重ねるので、DOM でも WebGL でも同じに見える。
export function attachKittyPlaceholderLayer(view: Terminal, placements: KittyVirtualPlacements): IDisposable {
  const canvas = document.createElement("canvas");
  canvas.className = "sshc-kitty-placeholder-images";
  const reusable = view.buffer.active.getNullCell();
  let rows: PlaceholderRun[][] = [];

  const readRows = (start: number, end: number): boolean => {
    const buffer = view.buffer.active;
    let found = false;
    for (let row = start; row <= end; row += 1) {
      const line = buffer.getLine(buffer.viewportY + row);
      const runs = line === undefined ? [] : placeholderRuns(line, view.cols, reusable);
      found ||= runs.length > 0 || (rows[row]?.length ?? 0) > 0;
      rows[row] = runs;
    }
    return found;
  };

  const drawingsOnScreen = (css: { cell: Size }, pixelRatio: number) => placeholderDrawings(rows, {
    find: placements.find,
    cell: { width: css.cell.width * pixelRatio, height: css.cell.height * pixelRatio },
    pixelRatio,
  });

  const redraw = () => {
    const css = view.dimensions?.css;
    const pixelRatio = window.devicePixelRatio;
    const drawings = css === undefined ? [] : drawingsOnScreen(css, pixelRatio);
    const context = drawings.length === 0 ? null : canvas.getContext("2d");
    if (css === undefined || context === null) {
      canvas.remove();
      return;
    }
    // 大きさを入れ直すと canvas は空になり、描き方の状態も戻る。
    canvas.width = Math.round(css.canvas.width * pixelRatio);
    canvas.height = Math.round(css.canvas.height * pixelRatio);
    canvas.style.width = `${css.canvas.width}px`;
    canvas.style.height = `${css.canvas.height}px`;
    draw(context, drawings);
    if (!canvas.isConnected) terminalScreen(view)?.appendChild(canvas);
  };

  const rendered = view.onRender(({ start, end }) => {
    // 画像が無ければ、描くものも無い。ほとんどのターミナルはここで済む。
    if (placements.isEmpty && !canvas.isConnected) return;
    rows.length = Math.min(rows.length, view.rows);
    if (readRows(start, end)) redraw();
  });
  return {
    dispose() {
      rendered.dispose();
      canvas.remove();
      rows = [];
    },
  };
}
