import type { ITerminalOptions, ITheme } from "@xterm/xterm";
import type { TerminalAppearance } from "./appearance";

// ターミナルのカーソルと文字の描き方（形、点滅、色、太さ、コントラスト）を、接続ごとの見た目とプリセットから決め、
// xterm.js のオプションと配色に直す。

export const cursorStyles = ["block", "bar", "underline"] as const;
export type CursorStyle = (typeof cursorStyles)[number];

export const inactiveCursorStyles = ["outline", "block", "bar", "underline", "none"] as const;
export type InactiveCursorStyle = (typeof inactiveCursorStyles)[number];

// CSS の font-weight が名前を付けている太さ。
export const fontWeights = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

// バーの太さの範囲（px）。上限は、いちばん小さいフォントサイズ（8px）のセルの幅を超えない太さ。
export const cursorWidthRange = { min: 1, max: 8 } as const;

// コントラスト比の選択肢。1 は色を変えない。3 は大きな文字、4.5 と 7 は本文の WCAG の AA と AAA の下限。
export const contrastRatios = [1, 3, 4.5, 7] as const;

export type TerminalLook = {
  readonly cursorStyle: CursorStyle;
  // cursorBlink は、設定が点滅を選んでいるか。OS が動きを減らす設定のときと、終わったセッションでは、選んでいても
  // 点滅させない（lookOptions の blinkAllowed）。
  readonly cursorBlink: boolean;
  readonly cursorInactiveStyle: InactiveCursorStyle;
  readonly cursorWidth: number;
  // cursorColor・selectionBackground・selectionForeground は、自分で決めた色（#rrggbb）。空なら配色の色。
  readonly cursorColor: string;
  readonly selectionBackground: string;
  readonly selectionForeground: string;
  readonly fontWeight: number;
  readonly fontWeightBold: number;
  readonly boldInBrightColors: boolean;
  readonly minimumContrastRatio: number;
};

// 何も選んでいないときの描き方。xterm.js の既定と同じ値である。
export const standardTerminalLook: TerminalLook = {
  cursorStyle: "block",
  cursorBlink: true,
  cursorInactiveStyle: "outline",
  cursorWidth: 1,
  cursorColor: "",
  selectionBackground: "",
  selectionForeground: "",
  fontWeight: 400,
  fontWeightBold: 700,
  boldInBrightColors: true,
  minimumContrastRatio: 1,
};

// terminalLookOf は、項目ごとに、接続の見た目、プリセットの見た目、既定の順で選ぶ。
export function terminalLookOf(forConnection: TerminalAppearance | undefined, overall: TerminalAppearance | undefined): TerminalLook {
  const chosen = { ...overall, ...forConnection };
  return {
    cursorStyle: chosen.cursorStyle ?? standardTerminalLook.cursorStyle,
    cursorBlink: chosen.cursorBlink ?? standardTerminalLook.cursorBlink,
    cursorInactiveStyle: chosen.cursorInactiveStyle ?? standardTerminalLook.cursorInactiveStyle,
    cursorWidth: chosen.cursorWidth ?? standardTerminalLook.cursorWidth,
    cursorColor: chosen.cursorColor ?? "",
    selectionBackground: chosen.selectionBackground ?? "",
    selectionForeground: chosen.selectionForeground ?? "",
    fontWeight: chosen.fontWeight ?? standardTerminalLook.fontWeight,
    fontWeightBold: chosen.fontWeightBold ?? standardTerminalLook.fontWeightBold,
    boldInBrightColors: chosen.boldInBrightColors ?? standardTerminalLook.boldInBrightColors,
    minimumContrastRatio: chosen.minimumContrastRatio ?? standardTerminalLook.minimumContrastRatio,
  };
}

// storedLook は、look のうち既定と違う項目だけを、保存する見た目の形で返す。
export function storedLook(look: TerminalLook): TerminalAppearance {
  return {
    ...(look.cursorStyle === "block" ? {} : { cursorStyle: look.cursorStyle }),
    ...(look.cursorBlink ? {} : { cursorBlink: false }),
    ...(look.cursorInactiveStyle === "outline" ? {} : { cursorInactiveStyle: look.cursorInactiveStyle }),
    ...(look.cursorWidth === standardTerminalLook.cursorWidth ? {} : { cursorWidth: look.cursorWidth }),
    ...(look.cursorColor === "" ? {} : { cursorColor: look.cursorColor }),
    ...(look.selectionBackground === "" ? {} : { selectionBackground: look.selectionBackground }),
    ...(look.selectionForeground === "" ? {} : { selectionForeground: look.selectionForeground }),
    ...(look.fontWeight === standardTerminalLook.fontWeight ? {} : { fontWeight: look.fontWeight }),
    ...(look.fontWeightBold === standardTerminalLook.fontWeightBold ? {} : { fontWeightBold: look.fontWeightBold }),
    ...(look.boldInBrightColors ? {} : { boldInBrightColors: false }),
    ...(look.minimumContrastRatio === standardTerminalLook.minimumContrastRatio ? {} : { minimumContrastRatio: look.minimumContrastRatio }),
  };
}

type LookOptions = Required<Pick<ITerminalOptions,
  "cursorStyle" | "cursorBlink" | "cursorInactiveStyle" | "cursorWidth" | "fontWeight" | "fontWeightBold" | "drawBoldTextInBrightColors" | "minimumContrastRatio">>;

// lookOptions は、look を xterm.js のオプションに直す。blinkAllowed は、いま点滅させてよいか（動きを減らす設定で
// なく、セッションが動いている）。
export function lookOptions(look: TerminalLook, blinkAllowed: boolean): LookOptions {
  return {
    cursorStyle: look.cursorStyle,
    cursorBlink: look.cursorBlink && blinkAllowed,
    cursorInactiveStyle: look.cursorInactiveStyle,
    cursorWidth: look.cursorWidth,
    fontWeight: look.fontWeight,
    fontWeightBold: look.fontWeightBold,
    drawBoldTextInBrightColors: look.boldInBrightColors,
    minimumContrastRatio: look.minimumContrastRatio,
  };
}

// themeWithLook は、配色 theme のカーソルと選択範囲の色を、look が決めた色に替える。
export function themeWithLook(theme: ITheme, look: TerminalLook): ITheme {
  return {
    ...theme,
    ...(look.cursorColor === "" ? {} : { cursor: look.cursorColor }),
    ...(look.selectionBackground === "" ? {} : { selectionBackground: look.selectionBackground }),
    ...(look.selectionForeground === "" ? {} : { selectionForeground: look.selectionForeground }),
  };
}
