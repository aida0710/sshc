import { describe, expect, it } from "vitest";
import { placeholderDrawings } from "./kittyPlaceholderDrawings";
import type { PlaceholderRun } from "./kittyPlaceholderRuns";
import type { VirtualPlacement } from "./kittyVirtualPlacements";

const cell = { width: 10, height: 20 };

function drawingsOf(rows: PlaceholderRun[][], { width, height, columns, rows: boxRows }: { width: number; height: number } & Partial<VirtualPlacement>, pixelRatio = 1) {
  const bitmap = { width, height } as ImageBitmap;
  const placement = { columns, rows: boxRows };
  return placeholderDrawings(rows, {
    find: (imageId) => (imageId === 1 ? { bitmap, placement } : undefined),
    cell: { width: cell.width * pixelRatio, height: cell.height * pixelRatio },
    pixelRatio,
  });
}

function run(values: Partial<PlaceholderRun>): PlaceholderRun {
  return { imageId: 1, placementId: 0, imageRow: 0, imageColumn: 0, column: 0, cells: 1, ...values };
}

describe("置き場所文字の所に描く画像", () => {
  it("画像を縦横比のまま枠に収め、余りを両側に分ける", () => {
    // 枠は 40×40。横長の画像は、上下に 10 ずつ余る。
    const [drawing] = drawingsOf([[run({ column: 3, cells: 4 })]], { width: 200, height: 100, columns: 4, rows: 2 });
    expect(drawing!.destination).toEqual({ x: 30, y: 10, width: 40, height: 20 });
  });

  it("枠の途中から見えていても、枠の全体の位置に合わせて描く", () => {
    const [drawing] = drawingsOf([[run({ imageRow: 1, imageColumn: 2, column: 5, cells: 2 })]], { width: 40, height: 40, columns: 4, rows: 2 });
    expect(drawing!.destination).toEqual({ x: 30, y: -20, width: 40, height: 40 });
    expect(drawing!.cells).toEqual([{ x: 50, y: 0, width: 20, height: 20 }]);
  });

  it("同じ枠の行を1回で描き、離れた所の同じ画像は別に描く", () => {
    const rows = [
      [run({ cells: 4 }), run({ column: 6, cells: 4 })],
      [run({ imageRow: 1, cells: 4 })],
    ];
    const drawings = drawingsOf(rows, { width: 40, height: 40, columns: 4, rows: 2 });
    expect(drawings.map(({ cells }) => cells.length)).toEqual([2, 1]);
  });

  it("枠の大きさが無ければ画像の大きさから、片方だけなら縦横比から決める", () => {
    const natural = drawingsOf([[run({})]], { width: 25, height: 20 });
    // 3列×1行の枠（30×20）。
    expect(natural[0]!.destination).toEqual({ x: 2.5, y: 0, width: 25, height: 20 });
    const byColumns = drawingsOf([[run({})]], { width: 100, height: 100, columns: 4 });
    expect(byColumns[0]!.destination).toEqual({ x: 0, y: 0, width: 40, height: 40 });
    const byRows = drawingsOf([[run({})]], { width: 100, height: 100, rows: 1 });
    expect(byRows[0]!.destination).toEqual({ x: 0, y: 0, width: 20, height: 20 });
  });

  it("画素の細かい画面では、同じマスの枠を画面の画素で数える", () => {
    const [drawing] = drawingsOf([[run({})]], { width: 25, height: 20 }, 2);
    expect(drawing!.destination).toEqual({ x: 5, y: 0, width: 50, height: 40 });
  });

  it("画像の無い置き場所文字には何も描かない", () => {
    expect(drawingsOf([[run({ imageId: 2 })]], { width: 10, height: 10 })).toEqual([]);
  });
});
