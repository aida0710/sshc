import type { IBufferCell, ITheme } from "@xterm/xterm";

// cellColours は、ターミナルのマスの字と地の色を、CSS の色（#rrggbb）として読む。指定の無い色（配色の既定の
// 字と地）は undefined で返し、どの色に描かれるかは呼ぶ側が決める。

// プログラムが番号で選ぶ16色（SGR 30〜37 と 90〜97）を、配色が持つ名前で並べたもの。
const themeColourNames = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const satisfies readonly (keyof ITheme)[];
// 256色の 6×6×6 の色の立方体（16〜231番）の、各原色の6段階。xterm が決めた値である。
const cubeLevels = [0, 95, 135, 175, 215, 255] as const;
// 灰色の段（232〜255番）は greyStart から始まり、greyStep ずつ明るくなる。
const greyStart = 8;
const greyStep = 10;

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

// paletteColour は、256色の番号の色である。16色は配色のもの、残りは色の立方体と灰色の段である。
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

// cellForeground は、マスに指定された字の色である。反転（SGR 7）は見ない。
export function cellForeground(cell: IBufferCell, theme: ITheme): string | undefined {
  if (cell.isFgRGB()) return rgbColour(cell.getFgColor());
  if (cell.isFgPalette()) return paletteColour(cell.getFgColor(), theme);
  return undefined;
}

// cellBackground は、マスに指定された地の色である。反転（SGR 7）は見ない。
export function cellBackground(cell: IBufferCell, theme: ITheme): string | undefined {
  if (cell.isBgRGB()) return rgbColour(cell.getBgColor());
  if (cell.isBgPalette()) return paletteColour(cell.getBgColor(), theme);
  return undefined;
}
