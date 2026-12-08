import type { IBufferCell, ITheme, Terminal } from "@xterm/xterm";
import { cellBackground, cellForeground } from "./cellColours";

// ScreenPreviewRun は、縮小画面の行の中で、同じ見た目が続くマスのまとまりである。colour と fill が無ければ、
// ターミナルの既定の字の色と地の色で描く。
export type ScreenPreviewRun = {
  text: string;
  colour?: string;
  fill?: string;
  bold: boolean;
  dim: boolean;
};

// ScreenPreview は、ターミナルがいちばん下に出している1画面ぶんの写しである。セッションの全体表示
// （SessionOverview）のタイルに、小さく描く。cols は行の幅（マスの数）。background と foreground は
// ターミナルの既定の地と字の色で、透明（背景の画像を透かすターミナル）なら undefined。fontFamily は
// ターミナルの字体で、Claude Code のモードの印のように、ターミナルの字体にしか無い字も同じに描くために持つ。
export type ScreenPreview = {
  cols: number;
  rows: ScreenPreviewRun[][];
  background?: string;
  foreground?: string;
  fontFamily?: string;
  // underChat は、写したときに、スマホのチャットがターミナルを覆っていたか（TerminalView が付ける）。
  underChat?: boolean;
};

type PreviewedTerminal = Pick<Terminal, "buffer" | "rows" | "cols" | "options">;

// screenPreviewOf は、ターミナルのいちばん下の1画面を写す。さかのぼって読んでいても、プログラムがいま描いて
// いる画面を写す（shownScreenText と同じ範囲）。全体表示を開いたときに1回だけ読み、出力を追い続けない。
export function screenPreviewOf(view: PreviewedTerminal): ScreenPreview {
  const theme = view.options.theme ?? {};
  const buffer = view.buffer.active;
  const rows: ScreenPreviewRun[][] = [];
  for (let row = 0; row < view.rows; row += 1) {
    rows.push(previewRow(buffer.getLine(buffer.baseY + row), view.cols, theme));
  }
  return {
    cols: view.cols,
    rows,
    ...opaqueColour("background", theme.background),
    ...opaqueColour("foreground", theme.foreground),
    ...(view.options.fontFamily === undefined || view.options.fontFamily === "" ? {} : { fontFamily: view.options.fontFamily }),
  };
}

// opaqueColour は、色が見える色のときだけ { [name]: 色 } を返す。末尾の2桁が 00 の #rrggbbaa は透明である。
function opaqueColour(name: "background" | "foreground", colour: string | undefined): Partial<Record<typeof name, string>> {
  if (colour === undefined || colour === "" || /^#[0-9a-f]{6}00$/i.test(colour)) return {};
  return { [name]: colour };
}

type Line = ReturnType<Terminal["buffer"]["active"]["getLine"]>;

// previewRow は、1行を見た目の同じまとまりに分ける。行の終わりの、何も書いていない空白は描かない。
function previewRow(line: Line, cols: number, theme: ITheme): ScreenPreviewRun[] {
  if (line === undefined) return [];
  const reused = line.getCell(0);
  if (reused === undefined) return [];
  const end = drawnEnd(line, Math.min(cols, line.length), reused);
  const runs: ScreenPreviewRun[] = [];
  for (let column = 0; column < end; column += 1) {
    const cell = line.getCell(column, reused);
    if (cell === undefined) break;
    // 幅の広い字の後ろ半分は、前のマスが描く。
    if (cell.getWidth() === 0) continue;
    appendCell(runs, cellRun(cell, theme));
  }
  return runs;
}

// drawnEnd は、行の終わりから、字も地の色も無いマスを除いた幅である。
function drawnEnd(line: NonNullable<Line>, width: number, reused: IBufferCell): number {
  let end = width;
  while (end > 0) {
    const cell = line.getCell(end - 1, reused);
    if (cell === undefined || cell.getChars().trim() !== "" || !cell.isBgDefault()) break;
    end -= 1;
  }
  return end;
}

function cellRun(cell: IBufferCell, theme: ITheme): ScreenPreviewRun {
  let colour = cellForeground(cell, theme);
  let fill = cellBackground(cell, theme);
  if (cell.isInverse() !== 0) [colour, fill] = [fill ?? theme.background, colour ?? theme.foreground];
  const text = cell.isInvisible() !== 0 || cell.getChars() === "" ? " ".repeat(cell.getWidth()) : cell.getChars();
  return {
    text,
    ...(colour === undefined ? {} : { colour }),
    ...(fill === undefined ? {} : { fill }),
    bold: cell.isBold() !== 0,
    dim: cell.isDim() !== 0,
  };
}

// appendCell は、前のまとまりと見た目が同じなら字をつなげ、違えば新しいまとまりを始める。
function appendCell(runs: ScreenPreviewRun[], next: ScreenPreviewRun) {
  const last = runs[runs.length - 1];
  if (last !== undefined && last.colour === next.colour && last.fill === next.fill && last.bold === next.bold && last.dim === next.dim) {
    last.text += next.text;
    return;
  }
  runs.push(next);
}
