import type { IBufferCell, IBufferLine, ITheme } from "@xterm/xterm";
import { cellBackground, cellForeground } from "./cellColours";

// プログラムの背景色: Vim・Helix などが画面いっぱいに塗った地の色や、プログラムが OSC 11 で設定した地の色。
// ターミナルの余白（と PC のヘッダー）をこの色にすると、ペインが1色に見える（Rex の「Fill with program colors」）。
// ここは、画面の状態からその色を決める純粋な処理だけを持つ。ターミナルにつなぐのは programBackgroundWatch.ts。

// ProgramBackgroundFill は設定の値である（プリセットの terminal.programBackground）。
// - off: 使わない
// - auto: 全画面のプログラム（代替画面）が画面を塗ったときと、プログラムが背景色を設定したときだけ使う
// - always: 代替画面でなくても、画面の上下の端の行が同じ1色なら使う
export type ProgramBackgroundFill = "off" | "auto" | "always";

export const defaultProgramBackgroundFill = "auto" satisfies ProgramBackgroundFill;

// StoredProgramBackground は、プリセットに書く形である。既定（自動）は書かない。
type StoredProgramBackground = { programBackground?: Exclude<ProgramBackgroundFill, typeof defaultProgramBackgroundFill> };

export function programBackgroundFillOf(settings: { programBackground?: StoredProgramBackground["programBackground"] | undefined }): ProgramBackgroundFill {
  return settings.programBackground ?? defaultProgramBackgroundFill;
}

export function storedProgramBackground(fill: ProgramBackgroundFill): StoredProgramBackground {
  return fill === defaultProgramBackgroundFill ? {} : { programBackground: fill };
}

// rowBackground は、行のすべてのマスが見せている地の色が1色なら、その色を返す。マスごとに違うとき、配色の既定の
// 地のマスがあるとき（プログラムが塗っていない）は undefined。反転（SGR 7）のマスは、字の色が地に見える。
export function rowBackground(line: IBufferLine | undefined, { cols, theme }: { cols: number; theme: ITheme }): string | undefined {
  if (line === undefined) return undefined;
  const reused = line.getCell(0);
  if (reused === undefined) return undefined;
  let shown: string | undefined;
  for (let column = 0; column < Math.min(cols, line.length); column += 1) {
    const cell = line.getCell(column, reused);
    if (cell === undefined) return undefined;
    // 全角の字の後ろ半分は、前半分と同じ地である。
    if (cell.getWidth() === 0) continue;
    const colour = shownBackground(cell, theme);
    if (colour === undefined) return undefined;
    if (shown !== undefined && colour !== shown) return undefined;
    shown = colour;
  }
  return shown;
}

// rowEndsPainted は、行の左端と右端のマスを、プログラムが塗っているか（配色の既定の地ではないか）を返す。
export function rowEndsPainted(line: IBufferLine | undefined, { cols, theme }: { cols: number; theme: ITheme }): boolean {
  if (line === undefined) return false;
  return [0, Math.min(cols, line.length) - 1].every((column) => {
    const cell = line.getCell(column);
    return cell !== undefined && shownBackground(cell, theme) !== undefined;
  });
}

// shownBackground は、マスが見せている地の色である。反転（SGR 7）のマスは、字の色が地に見える。配色の既定の地は
// undefined。
function shownBackground(cell: IBufferCell, theme: ITheme): string | undefined {
  return cell.isInverse() !== 0 ? (cellForeground(cell, theme) ?? theme.foreground) : cellBackground(cell, theme);
}

// ProgramScreen は、色を決めるのに読む画面の状態である。
export type ProgramScreen = {
  // setByProgram は、プログラムが OSC 11 で設定した地の色。設定していない（OSC 111 で戻した）なら null。
  setByProgram: string | null;
  // fullScreen は、代替画面（全画面のプログラムが使う画面）を出しているか。
  fullScreen: boolean;
  // topRow・bottomRow は、画面のいちばん上と下の行の地の色（rowBackground）。
  topRow: string | undefined;
  bottomRow: string | undefined;
  // bodyPainted は、すべての行の両端のマスをプログラムが塗っているか（rowEndsPainted）。
  bodyPainted: boolean;
  // redrawing は、ターミナルの大きさが変わったあと、プログラムがまだ端の行を塗り直していないか。xterm.js は大きさを
  // 変えると増えた行を空けたまま描き、全画面のプログラムは SIGWINCH を受けてから塗り直す。代替画面でだけ見る。
  redrawing: boolean;
};

// programBackgroundOf は、余白に使う色を決める。使わないなら null。current は今使っている色である。
//
// 塗り始めるのは、上下の端の行の両方が同じ1色で、間の行の両端も塗られているときである。端の行が1行だけなら、
// 色の付いた出力の1行でも当たる。間を見ないと、上と下に同じ色の帯（題と操作の案内）を置いて中を塗らないプログラム
// でも当たる。塗り始めたあとは、端の行のどちらかがまだその色なら保つ。Vim のカーソルの行（cursorline）や検索の
// 強調が端の行に来ても、余白の色が点滅しないようにするためである。大きさが変わって塗り直すのを待つあいだも保つ。
export function programBackgroundOf(fill: ProgramBackgroundFill, screen: ProgramScreen, current: string | null): string | null {
  if (fill === "off") return null;
  if (screen.setByProgram !== null) return screen.setByProgram;
  if (fill === "auto" && !screen.fullScreen) return null;
  if (current !== null && ((screen.fullScreen && screen.redrawing) || screen.topRow === current || screen.bottomRow === current)) return current;
  if (screen.bodyPainted && screen.topRow !== undefined && screen.topRow === screen.bottomRow) return screen.topRow;
  return null;
}

// xparseColour は、OSC 11 の色の書き方（rgb:r/g/b を 1〜4 桁の16進で、または #rgb・#rrggbb・#rrrgggbbb・
// #rrrrggggbbbb）を #rrggbb にする。xterm.js が受け付ける形と同じである。読めない形（色の名前など）は undefined。
export function xparseColour(spec: string): string | undefined {
  const text = spec.trim().toLowerCase();
  const channels = text.startsWith("rgb:") ? rgbChannels(text.slice("rgb:".length)) : hashChannels(text);
  if (channels === undefined) return undefined;
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function rgbChannels(body: string): number[] | undefined {
  const parts = body.split("/");
  if (parts.length !== 3 || !parts.every((part) => /^[0-9a-f]{1,4}$/.test(part)) || new Set(parts.map((part) => part.length)).size !== 1) return undefined;
  // 1〜4 桁のそれぞれの最大値（f、ff、fff、ffff）を 255 に合わせる。
  return parts.map((part) => Math.round((Number.parseInt(part, 16) / (16 ** part.length - 1)) * 255));
}

function hashChannels(text: string): number[] | undefined {
  if (!/^#(?:[0-9a-f]{3}){1,4}$/.test(text)) return undefined;
  const digits = (text.length - 1) / 3;
  // # の形は、各色の上位 8 ビットを読む（1桁なら、その桁を上位の4ビットに置く）。X11 の決まりで、xterm.js も同じに読む。
  return [0, 1, 2].map((index) => {
    const value = Number.parseInt(text.slice(1 + index * digits, 1 + (index + 1) * digits), 16);
    return digits === 1 ? value << 4 : value >> ((digits - 2) * 4);
  });
}
