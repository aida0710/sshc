import type { components } from "../api/schema";
import { storedFontFamily } from "./terminalFontChoice";

export type TerminalAppearance = components["schemas"]["TerminalAppearance"];
type HostMetadata = components["schemas"]["HostMetadata"];
export type Resolved = {
  readonly palette: string;
  // lightPalette は、画面のテーマがライトのあいだの配色（themePalette.ts）。空なら palette と同じ。
  readonly lightPalette: string;
  readonly font: string;
  // fontFamily は、名前で書いたフォントの並び（terminalFontChoice.ts）。空でなければ font より先に使う。
  readonly fontFamily: string;
  readonly background: string;
  // backgroundFromConnection は、background を接続ごとの見た目が選んだか。選んだ画像は、その設定を持つエンジンの
  // ライブラリにある（backgroundImage.ts）。
  readonly backgroundFromConnection: boolean;
  readonly tint: number | undefined;
  // backgroundColor は、配色の地の色の代わりに使う色（#rrggbb）。選んでいなければ空。
  readonly backgroundColor: string;
};
export const defaultTint = 55;
export function resolveAppearance(
  forConnection: TerminalAppearance | undefined,
  overall: TerminalAppearance | undefined,
): Resolved {
  const pick = (key: "background" | "backgroundColor"): string =>
    forConnection?.[key] !== undefined && forConnection[key] !== ""
      ? forConnection[key]
      : (overall?.[key] ?? "");
  // 配色とライト用の配色、用意したフォントと名前で書いた並びは、それぞれ1組で選ぶ。接続がどちらかを選んでいれば、
  // その接続の組を使う。組の片方だけをプリセットから足すと、接続で選んだものと違う組み合わせになるためである。
  const pickPair = <First extends keyof TerminalAppearance, Second extends keyof TerminalAppearance>(first: First, second: Second) => {
    const chosenHere = (forConnection?.[first] ?? "") !== "" || (forConnection?.[second] ?? "") !== "";
    const source = chosenHere ? forConnection : overall;
    return { first: String(source?.[first] ?? ""), second: String(source?.[second] ?? "") };
  };
  const palettes = pickPair("palette", "lightPalette");
  const fonts = pickPair("font", "fontFamily");
  const tint = forConnection?.backgroundTint ?? overall?.backgroundTint;
  const backgroundFromConnection = (forConnection?.background ?? "") !== "";
  return {
    palette: palettes.first,
    lightPalette: palettes.second,
    font: fonts.first,
    fontFamily: fonts.second,
    background: pick("background"),
    backgroundFromConnection,
    tint,
    backgroundColor: pick("backgroundColor"),
  };
}
export type AppearanceChange = { [Key in keyof TerminalAppearance]?: TerminalAppearance[Key] | undefined };

export function chooseAppearance(metadata: HostMetadata, change: AppearanceChange): HostMetadata {
  const merged: AppearanceChange = { ...metadata.appearance, ...change };
  const kept = Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined && value !== ""),
  ) as TerminalAppearance;
  const { appearance: _dropped, ...rest } = metadata;
  return Object.keys(kept).length === 0 ? rest : { ...rest, appearance: kept };
}
export function appearanceOf(chosen: {
  palette: string;
  lightPalette: string;
  font: string;
  fontFamily: string;
  background: string;
  tint: number | undefined;
  backgroundColor: string;
}): { appearance?: TerminalAppearance } {
  const appearance: TerminalAppearance = {
    ...(chosen.palette === "" ? {} : { palette: chosen.palette }),
    // ライト用の配色は、配色を選んでいるときだけ意味を持つ。配色がテーマに合わせるなら、ライトでもテーマに合わせる。
    ...(chosen.palette === "" || chosen.lightPalette === "" ? {} : { lightPalette: chosen.lightPalette }),
    ...(chosen.font === "" ? {} : { font: chosen.font }),
    ...(storedFontFamily(chosen.fontFamily) === "" ? {} : { fontFamily: storedFontFamily(chosen.fontFamily) }),
    ...(chosen.background === "" ? {} : { background: chosen.background }),
    ...(chosen.background === "" || chosen.tint === undefined ? {} : { backgroundTint: chosen.tint }),
    ...(chosen.backgroundColor === "" ? {} : { backgroundColor: chosen.backgroundColor }),
  };
  return Object.keys(appearance).length === 0 ? {} : { appearance };
}
