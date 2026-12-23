import type { PlacedKittyImage, VirtualPlacement } from "./kittyVirtualPlacements";
import type { PlaceholderRun } from "./kittyPlaceholderRuns";

export type Rect = { x: number; y: number; width: number; height: number };

// PlaceholderDrawing は、画像1枚の描き方である。画像は destination に収まる大きさで描き、cells のマスの中だけに出す。
export type PlaceholderDrawing = { bitmap: ImageBitmap; destination: Rect; cells: Rect[] };

export type Size = { width: number; height: number };

function specified(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

// boxCells は、画像を収める枠のマスの数である。片方だけ決まっていれば、もう片方は画像の縦横比から決める。
function boxCells(bitmap: Size, placement: VirtualPlacement, cell: Size): { columns: number; rows: number } {
  const columns = specified(placement.columns);
  const rows = specified(placement.rows);
  if (columns !== undefined && rows !== undefined) return { columns, rows };
  if (columns !== undefined) return { columns, rows: Math.ceil(columns * cell.width * bitmap.height / bitmap.width / cell.height) };
  if (rows !== undefined) return { columns: Math.ceil(rows * cell.height * bitmap.width / bitmap.height / cell.width), rows };
  return { columns: Math.ceil(bitmap.width / cell.width), rows: Math.ceil(bitmap.height / cell.height) };
}

// fitted は、画像を縦横比のまま枠に収め、余りを両側に等しく分けた矩形である。
function fitted(bitmap: Size, box: Rect): Rect {
  const scale = Math.min(box.width / bitmap.width, box.height / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

// placeholderDrawings は、画面の行ごとの置き場所文字の並び rows から、描く画像を求める。大きさと位置は、画面の画素で
// 数える。同じ画像の同じ枠に属する並びは1つにまとめる。行ごとに分けて描くと、拡大・縮小した画像の行の境目に筋が出る。
export function placeholderDrawings(rows: readonly (readonly PlaceholderRun[])[], { find, cell, pixelRatio }: {
  find: (imageId: number, placementId: number) => PlacedKittyImage | undefined;
  // cell は1マスの大きさ、pixelRatio は CSS の1画素あたりの画面の画素の数である。
  cell: Size;
  pixelRatio: number;
}): PlaceholderDrawing[] {
  const cssCell = { width: cell.width / pixelRatio, height: cell.height / pixelRatio };
  const drawings = new Map<string, PlaceholderDrawing>();
  rows.forEach((runs, row) => {
    for (const run of runs) {
      const left = run.column - run.imageColumn;
      const top = row - run.imageRow;
      const key = `${run.imageId}:${run.placementId}:${left}:${top}`;
      let drawing = drawings.get(key);
      if (drawing === undefined) {
        const placed = find(run.imageId, run.placementId);
        if (placed === undefined) continue;
        const { columns, rows: boxRows } = boxCells(placed.bitmap, placed.placement, cssCell);
        const box = { x: left * cell.width, y: top * cell.height, width: columns * cell.width, height: boxRows * cell.height };
        drawing = { bitmap: placed.bitmap, destination: fitted(placed.bitmap, box), cells: [] };
        drawings.set(key, drawing);
      }
      // マスの境目を画素にそろえ、隣のマスとの間に隙間も重なりも作らない。
      const x = Math.round(run.column * cell.width);
      const y = Math.round(row * cell.height);
      drawing.cells.push({
        x,
        y,
        width: Math.round((run.column + run.cells) * cell.width) - x,
        height: Math.round((row + 1) * cell.height) - y,
      });
    }
  });
  return [...drawings.values()];
}
