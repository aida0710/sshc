import type { Terminal } from "@xterm/xterm";
import type { ScreenCell } from "../conversation/terminalScreen";

type WaitedTerminal = Pick<Terminal, "onWriteParsed" | "buffer" | "rows">;
type ReadTerminal = Pick<Terminal, "buffer" | "rows" | "cols">;

// waitForOutput は、ターミナルが次の出力を描き、until が true を返すまで待つ。limitMs までに来なければ false。
// 送ったキーをプログラムが受け取って描き直したことを確かめるのに使う。待ち始めてから送ること（先に送ると、
// 描き直しを取り逃がす）。
export function waitForOutput(view: WaitedTerminal, limitMs: number, until: () => boolean = () => true): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (reached: boolean) => {
      clearTimeout(limit);
      parsed.dispose();
      resolve(reached);
    };
    const limit = setTimeout(() => settle(false), limitMs);
    const parsed = view.onWriteParsed(() => {
      if (until()) settle(true);
    });
  });
}

// watchRedraws は、ターミナルが出力を描くたびに onRedrawn を呼ぶ。返す関数で止める。
export function watchRedraws(view: WaitedTerminal, onRedrawn: () => void): () => void {
  const parsed = view.onWriteParsed(onRedrawn);
  return () => parsed.dispose();
}

// shownScreenText は、ターミナルのいちばん下の1画面ぶんの文字を返す。さかのぼって読んでいても、プログラムが
// いま描いている画面を返す。
export function shownScreenText(view: WaitedTerminal): string {
  const buffer = view.buffer.active;
  const lines: string[] = [];
  for (let row = 0; row < view.rows; row += 1) {
    lines.push(buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

// shownScreenCells は、shownScreenText と同じ1画面ぶんを、行ごとのマスの並びで返す。何も書いていないマスは空白にする。
export function shownScreenCells(view: ReadTerminal): ScreenCell[][] {
  const buffer = view.buffer.active;
  const rows: ScreenCell[][] = [];
  for (let row = 0; row < view.rows; row += 1) {
    const line = buffer.getLine(buffer.baseY + row);
    const cells: ScreenCell[] = [];
    for (let column = 0; line !== undefined && column < view.cols; column += 1) {
      const cell = line.getCell(column);
      if (cell === undefined || cell.getWidth() === 0) continue;
      cells.push({ text: cell.getChars() || " ", dim: cell.isDim() !== 0, inverse: cell.isInverse() !== 0 });
    }
    rows.push(cells);
  }
  return rows;
}
