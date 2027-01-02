import type { CSSProperties } from "react";
import { wordingInEveryLanguage } from "../i18n/wordingInEveryLanguage";
import { namesOfOthers, unusedNameFrom } from "../rules/duplicateNames";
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

// takenPaletteNames は、custom のうち ownId のほかの配色が使っている名前を返す。用意した配色と、同じ一覧に並ぶ、画面の
// テーマに従う配色（どの言語の画面の名前も）を含む。ownId は、namesOfOthers と同じ。
export function takenPaletteNames(custom: readonly TerminalPalette[], ownId: string | undefined): string[] {
  return [...wordingInEveryLanguage("terminal.paletteFollowsTheme"), ...palettes.map((palette) => palette.label), ...namesOfOthers(custom, ownId)];
}

// automaticPaletteName は、複製や取り込みで sshc が付ける名前 name を、custom にあるほかの配色と重複しないものにする。
export function automaticPaletteName(name: string, custom: readonly TerminalPalette[]): string {
  return unusedNameFrom(name, { takenNames: takenPaletteNames(custom, undefined), maxCharacters: maxCustomPaletteNameLength });
}

// paletteAttributes は、配色 name を要素に当てる属性。用意した配色は index.css の [data-term-palette] が色を決め、
// ユーザーが作った配色は style に色の変数を置く。name が空なら、画面のテーマの色のまま。
export function paletteAttributes(name: string, custom: readonly TerminalPalette[]): { "data-term-palette"?: string; style: CSSProperties } {
  const made = customPaletteOf(custom, name);
  if (made !== undefined) return { style: paletteStyle(made.colors) };
  return name === "" ? { style: {} } : { "data-term-palette": name, style: {} };
}
