import type { ITerminalOptions } from "@xterm/xterm";

// xterm.js が開いたままで受け付けるオプションのうち、設定に従うもの。
export type TerminalRuntimeSettings = Required<Pick<ITerminalOptions,
  | "fontSize" | "scrollback"
  | "cursorStyle" | "cursorBlink" | "cursorInactiveStyle" | "cursorWidth"
  | "fontWeight" | "fontWeightBold" | "drawBoldTextInBrightColors" | "minimumContrastRatio"
  | "lineHeight" | "letterSpacing"
  | "wordSeparator" | "scrollSensitivity" | "scrollOnUserInput" | "macOptionIsMeta" | "altClickMovesCursor"
  | "scrollbar" | "smoothScrollDuration">>;

// セルの大きさか、字を並べる幅を変えうるオプション。変わったら、行と列の数を合わせ直す。スクロールバーを隠すと、その
// 列のぶん字の幅が広がる。
const cellSizeOptions = ["fontSize", "fontWeight", "fontWeightBold", "lineHeight", "letterSpacing", "scrollbar"] as const satisfies readonly (keyof TerminalRuntimeSettings)[];

// xterm keeps these options live. Updating the React settings without copying
// them into the existing terminal leaves an open pane on its old values until
// the component is recreated.
export function applyTerminalRuntimeOptions(
  options: Partial<TerminalRuntimeSettings>,
  settings: TerminalRuntimeSettings,
): { refit: boolean } {
  const refit = cellSizeOptions.some((name) => options[name] !== settings[name]);
  Object.assign(options, settings);
  return { refit };
}
