import type { TerminalSize } from "./terminalSize";

// ターミナルを組み立てる前に、組み立てて大きさを合わせたあとの桁数と行数を計算する。xterm.js（CharSizeService と、
// DomRenderer・WebglRenderer の _updateDimensions）と FitAddon（proposeDimensions）と同じ式である。

export type TerminalDrawing = {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly letterSpacing: number;
  // webgl は、WebGL で描くか（drawsWithWebgl）。DOM の描き方とは、セルの丸め方が違う。
  readonly webgl: boolean;
  // padding は字の周りの余白、scrollbarWidth はスクロールバーに取る幅（px）。
  readonly padding: number;
  readonly scrollbarWidth: number;
};

// unfittedSize は、組み立てたばかりの、大きさを合わせる前のターミナルの桁数と行数である。
export const unfittedSize: TerminalSize = { cols: 80, rows: 24 };

// FitAddon が選ぶ、いちばん小さい桁数と行数。
const minimumFittedSize: TerminalSize = { cols: 2, rows: 1 };
// sshcエンジンが受け付ける、いちばん大きい桁数と行数（internal/terminal の MaxCols・MaxRows）。超えた大きさを載せると、
// セッションを開く要求ごと断られる。
const maximumEngineSize: TerminalSize = { cols: 1000, rows: 1000 };

type Box = { width: number; height: number };

// characterSize は、1字の幅と高さ（px）である。xterm.js と同じ測り方を使えないブラウザでは null。
function characterSize({ fontFamily, fontSize }: TerminalDrawing): Box | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  if (context === null) return null;
  context.font = `${fontSize}px ${fontFamily}`;
  const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText("W");
  const height = fontBoundingBoxAscent + fontBoundingBoxDescent;
  return width > 0 && height > 0 ? { width, height } : null;
}

// cellSize は、size の桁数と行数のターミナルが描く、1つのセルの大きさ（px）である。
function cellSize(character: Box, drawing: TerminalDrawing, size: TerminalSize): Box {
  const ratio = window.devicePixelRatio;
  const characterWidth = drawing.webgl ? Math.floor(character.width * ratio) : character.width * ratio;
  const width = characterWidth + Math.round(drawing.letterSpacing);
  const height = Math.floor(Math.ceil(character.height * ratio) * drawing.lineHeight);
  if (drawing.webgl) return { width: width / ratio, height: height / ratio };
  // DOM の描き方は、画面全体の幅と高さを px に丸めてから、桁数と行数で割る。
  return { width: Math.round(width * size.cols / ratio) / size.cols, height: Math.round(height * size.rows / ratio) / size.rows };
}

// fittedTerminalSize は、大きさ host（px）の箱に組み立てたターミナルの、大きさを合わせたあとの桁数と行数である。
// 測れないときと、sshcエンジンが受け付けない大きさのときは null。
export function fittedTerminalSize(host: Box, drawing: TerminalDrawing): TerminalSize | null {
  const character = characterSize(drawing);
  const width = Math.floor(host.width) - 2 * drawing.padding - drawing.scrollbarWidth;
  const height = Math.floor(host.height) - 2 * drawing.padding;
  if (character === null || width <= 0 || height <= 0) return null;
  const fitted = (size: TerminalSize): TerminalSize => {
    const cell = cellSize(character, drawing, size);
    return { cols: Math.max(minimumFittedSize.cols, Math.floor(width / cell.width)), rows: Math.max(minimumFittedSize.rows, Math.floor(height / cell.height)) };
  };
  // DOM の描き方のセルは桁数と行数で少し変わる。ターミナルは、組み立てたときと、出力を受け取るときに合わせるので、
  // 2回目に落ち着く数を使う。
  const settled = fitted(fitted(unfittedSize));
  return settled.cols <= maximumEngineSize.cols && settled.rows <= maximumEngineSize.rows ? settled : null;
}
