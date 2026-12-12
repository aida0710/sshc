import type { CSSProperties } from "react";
import { createPresetList } from "../settings/presetLibrary";
import { paletteStyle, type TerminalPalette } from "./paletteColors";
import { palettes, type Palette } from "./palettes";

// ユーザーが作ったターミナルの配色の一覧（metadata の terminalPalettes）と、配色の名前からターミナルの色を当てる
// 決まり。配色は、用意した配色の名前と同じ欄（見た目の palette・lightPalette）に、配色の id を書いて選ぶ。

// 作れる配色の数と、名前の文字数の上限。sshc エンジンの決まり（application の maxTerminalPalettes、
// maxTerminalPaletteNameLength）と同じにする。
export const maxCustomPalettes = 32;
export const maxCustomPaletteNameLength = 80;

// customPaletteList は、このマシンの sshc エンジンが持つ一覧である。リモートセッションでも、画面の見た目はこの
// マシンの設定で描く（docs/design.md「設定の置き場所」）。
export const customPaletteList = createPresetList<TerminalPalette>({
  endpoint: "/metadata/terminal-palettes",
  read: (metadata) => metadata.terminalPalettes,
});

export function customPaletteOf(custom: readonly TerminalPalette[], name: string): TerminalPalette | undefined {
  return name === "" ? undefined : custom.find((palette) => palette.id === name);
}

// paletteChoices は、選べる配色。用意した配色のあとに、ユーザーが作った配色を並べる。
export function paletteChoices(custom: readonly TerminalPalette[]): Palette[] {
  return [...palettes, ...custom.map((palette) => ({ name: palette.id, label: palette.name }))];
}

// paletteAttributes は、配色 name を要素に当てる属性。用意した配色は index.css の [data-term-palette] が色を決め、
// ユーザーが作った配色は style に色の変数を置く。name が空なら、画面のテーマの色のまま。
export function paletteAttributes(name: string, custom: readonly TerminalPalette[]): { "data-term-palette"?: string; style: CSSProperties } {
  const made = customPaletteOf(custom, name);
  if (made !== undefined) return { style: paletteStyle(made.colors) };
  return name === "" ? { style: {} } : { "data-term-palette": name, style: {} };
}
