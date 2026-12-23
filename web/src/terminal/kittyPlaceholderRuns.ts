import type { IBufferCell, IBufferLine } from "@xterm/xterm";
import { kittyPlaceholderMarks } from "./kittyPlaceholderMarkTable.generated";
import { kittyPlaceholder } from "./kittyPlaceholderText";

// PlaceholderRun は、画面の1行の中で、同じ画像の同じ行を左から順に表す置き場所文字の並びである。
export type PlaceholderRun = {
  imageId: number;
  // placementId は、下線の色が表す配置の番号である。0 は指定が無いことを表す。
  placementId: number;
  // imageRow と imageColumn は、並びの先頭が、画像の枠の中のどのマスかを表す。
  imageRow: number;
  imageColumn: number;
  // column と cells は、画面の行の中での先頭の列と、マスの数である。
  column: number;
  cells: number;
};

const markNumbers = new Map(kittyPlaceholderMarks.map((codepoint, number) => [codepoint, number]));

// 画像の番号の下の24ビットは文字の色で、上の8ビットは3つ目の結合文字で表す。
const lowImageIdBits = 0x1000000;

type PlaceholderCell = {
  lowImageId: number;
  placementId: number;
  row: number;
  column: number;
  highImageId: number;
};

function foregroundNumber(cell: IBufferCell): number {
  return cell.isFgRGB() || cell.isFgPalette() ? cell.getFgColor() : 0;
}

function underlineNumber(cell: IBufferCell): number {
  return cell.isUnderlineColorRGB() || cell.isUnderlineColorPalette() ? cell.getUnderlineColor() : 0;
}

// readPlaceholder は、マスが置き場所文字なら、それが画像のどこを表すかを返す。省かれた番号は、仕様の決まりで左隣の
// マス left から補い、補えなければ 0 にする。
function readPlaceholder(cell: IBufferCell, left: PlaceholderCell | undefined): PlaceholderCell | undefined {
  // 置き場所文字は必ず見えない属性で書かれている（hideKittyPlaceholders.ts）。ほとんどのマスはここで済む。
  if (cell.isInvisible() === 0) return undefined;
  const [character, ...marks] = [...cell.getChars()].map((text) => text.codePointAt(0)!);
  if (character !== kittyPlaceholder) return undefined;
  const [row, column, highImageId] = marks.map((codepoint) => markNumbers.get(codepoint));
  const lowImageId = foregroundNumber(cell);
  const placementId = underlineNumber(cell);
  const continuesLeft = left !== undefined && left.lowImageId === lowImageId && left.placementId === placementId
    && (row === undefined || row === left.row)
    && (column === undefined || column === left.column + 1);
  return {
    lowImageId,
    placementId,
    row: row ?? (continuesLeft ? left.row : 0),
    column: column ?? (continuesLeft ? left.column + 1 : 0),
    highImageId: highImageId ?? (continuesLeft ? left.highImageId : 0),
  };
}

// placeholderRuns は、画面の行 line にある置き場所文字を、並びごとに左から返す。reusable は、マスを読むたびにセルを
// 作らないための入れ物である。
export function placeholderRuns(line: IBufferLine, cols: number, reusable: IBufferCell): PlaceholderRun[] {
  const runs: PlaceholderRun[] = [];
  let left: PlaceholderCell | undefined;
  for (let x = 0; x < cols; x += 1) {
    const cell = line.getCell(x, reusable);
    const placeholder = cell === undefined ? undefined : readPlaceholder(cell, left);
    const run = runs.at(-1);
    if (placeholder !== undefined) {
      const imageId = placeholder.highImageId * lowImageIdBits + placeholder.lowImageId;
      const continuesRun = left !== undefined && run !== undefined
        && run.imageId === imageId && run.placementId === placeholder.placementId
        && run.imageRow === placeholder.row && run.imageColumn + run.cells === placeholder.column;
      if (continuesRun) run.cells += 1;
      else runs.push({ imageId, placementId: placeholder.placementId, imageRow: placeholder.row, imageColumn: placeholder.column, column: x, cells: 1 });
    }
    left = placeholder;
  }
  return runs;
}
