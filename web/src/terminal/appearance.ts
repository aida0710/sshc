import type { components } from "../api/schema";

export type TerminalAppearance = components["schemas"]["TerminalAppearance"];
type HostMetadata = components["schemas"]["HostMetadata"];
export type Resolved = {
  readonly palette: string;
  readonly font: string;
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
  const pick = (key: "palette" | "font" | "background" | "backgroundColor"): string =>
    forConnection?.[key] !== undefined && forConnection[key] !== ""
      ? forConnection[key]
      : (overall?.[key] ?? "");
  const tint = forConnection?.backgroundTint ?? overall?.backgroundTint;
  const backgroundFromConnection = (forConnection?.background ?? "") !== "";
  return { palette: pick("palette"), font: pick("font"), background: pick("background"), backgroundFromConnection, tint, backgroundColor: pick("backgroundColor") };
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
  font: string;
  background: string;
  tint: number | undefined;
  backgroundColor: string;
}): { appearance?: TerminalAppearance } {
  const appearance: TerminalAppearance = {
    ...(chosen.palette === "" ? {} : { palette: chosen.palette }),
    ...(chosen.font === "" ? {} : { font: chosen.font }),
    ...(chosen.background === "" ? {} : { background: chosen.background }),
    ...(chosen.background === "" || chosen.tint === undefined ? {} : { backgroundTint: chosen.tint }),
    ...(chosen.backgroundColor === "" ? {} : { backgroundColor: chosen.backgroundColor }),
  };
  return Object.keys(appearance).length === 0 ? {} : { appearance };
}
