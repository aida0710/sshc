import type { CSSProperties } from "react";
import type { components } from "../api/schema";

// ユーザーが作った配色の 20 の色と、画面がターミナルの色に使う CSS の変数（--ui-term-*）との対応。用意した配色
// （index.css の [data-term-palette]）と同じ変数に置くので、ターミナルも見本も同じ読み方で色を取る（theme.ts）。

export type TerminalPalette = components["schemas"]["TerminalPalette"];
export type PaletteColors = TerminalPalette["colors"];
export type PaletteColorKey = keyof PaletteColors;

// paletteColorKeys は、色の並び。設定の画面は、この順に色の欄を出す。
export const paletteColorKeys = [
  "background", "foreground", "cursor", "selection",
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const satisfies readonly PaletteColorKey[];

// normalColorKeys と brightColorKeys は、ANSI の標準の8色と明るい8色。見本の色の帯やタイルを、この順に並べる。
export const normalColorKeys = paletteColorKeys.slice(4, 12);
export const brightColorKeys = paletteColorKeys.slice(12);

const tokens: Record<PaletteColorKey, string> = {
  background: "bg",
  foreground: "fg",
  cursor: "cursor",
  selection: "selection",
  black: "black",
  red: "red",
  green: "green",
  yellow: "yellow",
  blue: "blue",
  magenta: "magenta",
  cyan: "cyan",
  white: "white",
  brightBlack: "bright-black",
  brightRed: "bright-red",
  brightGreen: "bright-green",
  brightYellow: "bright-yellow",
  brightBlue: "bright-blue",
  brightMagenta: "bright-magenta",
  brightCyan: "bright-cyan",
  brightWhite: "bright-white",
};

// paletteColorProperty は、色 key を置く CSS の変数の名前。
export function paletteColorProperty(key: PaletteColorKey): string {
  return `--ui-term-${tokens[key]}`;
}

// paletteStyle は、配色の色を、ターミナルの色の CSS の変数にしたもの。
export function paletteStyle(colors: PaletteColors): CSSProperties {
  return Object.fromEntries(paletteColorKeys.map((key) => [paletteColorProperty(key), colors[key]]));
}

// shownPaletteColors は、element に当たっているターミナルの色（用意した配色か、画面のテーマの色）。新しい配色を、
// 今見えている色から始めるために読む。色を読めない変数は、地か字の色で埋める。
export function shownPaletteColors(element: Element): PaletteColors {
  const styles = getComputedStyle(element);
  const read = (key: PaletteColorKey) => styles.getPropertyValue(paletteColorProperty(key)).trim();
  const background = hexColor(read("background")) ?? fallbackBackground;
  const foreground = hexColor(read("foreground"), background) ?? fallbackForeground;
  return Object.fromEntries(paletteColorKeys.map((key) => {
    const fallback = key === "background" ? background : foreground;
    return [key, hexColor(read(key), background) ?? fallback];
  })) as PaletteColors;
}

// 色を読めないとき（スタイルシートの無いページ）の地と字の色。画面の既定のダークのテーマの色である。
const fallbackBackground = "#14141a"; // palette-exempt
const fallbackForeground = "#e6e6ea"; // palette-exempt

// shownColor は、element に当たっている CSS の変数 variable の色（#rrggbb）。組み立てた CSS では、色が短い書き方（#rgb、
// #rrggbbaa）に縮むので、書き方によらず hexColor で読む。透かしのある色（選択範囲の背景など）は、ターミナルの地の色に
// 重ねた色にする。読めなければ null。
export function shownColor(element: Element, variable: string): string | null {
  const styles = getComputedStyle(element);
  const background = hexColor(styles.getPropertyValue(paletteColorProperty("background")));
  return hexColor(styles.getPropertyValue(variable), background ?? undefined);
}

const channel = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");

// hexColor は、CSS の色（#rgb、#rrggbb、#rrggbbaa、rgb()）を #rrggbb（小文字）にしたもの。透かしのある色は、under
// （#rrggbb）の上に重ねた色にする。読めなければ null。
export function hexColor(text: string, under?: string): string | null {
  const rgba = rgbaOf(text.trim().toLowerCase());
  if (rgba === null) return null;
  const base = under === undefined ? null : rgbaOf(under);
  const [red, green, blue, alpha] = rgba;
  if (alpha >= 1 || base === null) return `#${channel(red)}${channel(green)}${channel(blue)}`;
  const mix = (top: number, bottom: number) => top * alpha + bottom * (1 - alpha);
  return `#${channel(mix(red, base[0]))}${channel(mix(green, base[1]))}${channel(mix(blue, base[2]))}`;
}

function rgbaOf(text: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const pairs = full.match(/../g)!.map((pair) => Number.parseInt(pair, 16));
    return [pairs[0]!, pairs[1]!, pairs[2]!, pairs.length === 4 ? pairs[3]! / 255 : 1];
  }
  const parts = /^rgba?\(([^)]*)\)$/.exec(text)?.[1]?.split(/[\s,/]+/).filter((part) => part !== "");
  if (parts === undefined || parts.length < 3) return null;
  const numbers = parts.map((part) => part.endsWith("%") ? Number.parseFloat(part) / 100 : Number.parseFloat(part));
  if (numbers.some((value) => Number.isNaN(value))) return null;
  return [numbers[0]!, numbers[1]!, numbers[2]!, numbers[3] ?? 1];
}
