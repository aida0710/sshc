import type { IBufferCell, ITheme } from "@xterm/xterm";

// ターミナルのマスが指定した色を、テーマの色と 256色のパレットから #rrggbb にする。スクロールの端の行
// （edgeRow.ts）、セッションの縮小画面（screenPreview.ts）、プログラムの背景色の判定（programBackground.ts）が使う。

// プログラムが番号で指す16色（SGR 30〜37 と 90〜97）の、テーマでの名前。
const themeColourNames = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const satisfies readonly (keyof ITheme)[];
// 256色のパレットの 6×6×6 の色の立方体（16〜231）で、原色ごとに取る6段の値。xterm の決め方に合わせる。
const cubeLevels = [0, 95, 135, 175, 215, 255] as const;
// 灰色の段（232〜255）は、この値から greyStep ずつ明るくなる。
const greyStart = 8;
const greyStep = 10;

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

// paletteColour は、256色のパレットの番号の色である。テーマの16色、色の立方体、灰色の段のどれか。
export function paletteColour(index: number, theme: ITheme): string | undefined {
  if (index < themeColourNames.length) return theme[themeColourNames[index]!];
  if (index < 232) {
    const cube = index - 16;
    return hex(cubeLevels[Math.floor(cube / 36)]!, cubeLevels[Math.floor(cube / 6) % 6]!, cubeLevels[cube % 6]!);
  }
  const grey = greyStart + (index - 232) * greyStep;
  return hex(grey, grey, grey);
}

function rgbColour(value: number): string {
  return hex((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);
}

// cellForeground は、マスが字に指定した色である。ターミナルの既定の色なら undefined。
export function cellForeground(cell: IBufferCell, theme: ITheme): string | undefined {
  if (cell.isFgRGB()) return rgbColour(cell.getFgColor());
  if (cell.isFgPalette()) return paletteColour(cell.getFgColor(), theme);
  return undefined;
}

// cellBackground は、マスが地に指定した色である。ターミナルの既定の色なら undefined。
export function cellBackground(cell: IBufferCell, theme: ITheme): string | undefined {
  if (cell.isBgRGB()) return rgbColour(cell.getBgColor());
  if (cell.isBgPalette()) return paletteColour(cell.getBgColor(), theme);
  return undefined;
}
