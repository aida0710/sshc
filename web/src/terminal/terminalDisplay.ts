import type { ITerminalOptions } from "@xterm/xterm";
import type { components } from "../api/schema";

// 画面全体のターミナルの表示（スクロールバー、ホイールのなめらかなスクロール、分割したときのフォーカスの無いペインの
// 薄さ）を、プリセットから決め、xterm.js のオプションに直す。接続先ごとには変えない。

type StoredDisplay = Pick<components["schemas"]["EmbeddedTerminal"], "scrollbar" | "smoothScroll" | "inactivePaneOpacity">;

// フォーカスの無いペインの不透明度（%）の選択肢。100 は薄くしない。範囲は api/openapi.yaml の EmbeddedTerminal と同じ。
export const inactivePaneOpacities = [100, 85, 70, 55, 40] as const;

// xterm.js がスクロールバーに既定で取る幅。幅を名前で渡すと、スクロールバーの中に、検索の一致（useTerminalSearch.ts）と
// コマンド（commandScrollbarMarks.ts）のマーカーを描く列が付く。
const scrollbarWidthPx = 14;

// オプションの値は、開いているターミナルへ当て直すとき（runtimeOptions.ts）に前の値と === で比べるので、毎回作らない。
const shownScrollbar = { width: scrollbarWidthPx };
const hiddenScrollbar = { showScrollbar: false };

// なめらかなスクロールの長さ。VS Code のターミナルの smoothScrolling と同じ 125 ミリ秒にする。
const smoothScrollMilliseconds = 125;

export type TerminalDisplay = {
  readonly scrollbar: boolean;
  readonly smoothScroll: boolean;
  readonly inactivePaneOpacity: number;
};

export const standardTerminalDisplay: TerminalDisplay = { scrollbar: true, smoothScroll: false, inactivePaneOpacity: 100 };

export function terminalDisplayOf(settings: StoredDisplay): TerminalDisplay {
  return {
    scrollbar: settings.scrollbar ?? true,
    smoothScroll: settings.smoothScroll ?? false,
    inactivePaneOpacity: settings.inactivePaneOpacity ?? standardTerminalDisplay.inactivePaneOpacity,
  };
}

// storedDisplay は、display のうち既定と違う項目だけを、保存する形で返す。
export function storedDisplay(display: TerminalDisplay): StoredDisplay {
  return {
    ...(display.scrollbar ? {} : { scrollbar: false }),
    ...(display.smoothScroll ? { smoothScroll: true } : {}),
    ...(display.inactivePaneOpacity === standardTerminalDisplay.inactivePaneOpacity ? {} : { inactivePaneOpacity: display.inactivePaneOpacity }),
  };
}

type DisplayOptions = Required<Pick<ITerminalOptions, "scrollbar" | "smoothScrollDuration">>;

// displayOptions は、display を xterm.js のオプションに直す。OS が動きを減らす設定（reducedMotion）なら、なめらかに
// スクロールしない。
export function displayOptions(display: TerminalDisplay, reducedMotion: boolean): DisplayOptions {
  return {
    scrollbar: display.scrollbar ? shownScrollbar : hiddenScrollbar,
    smoothScrollDuration: display.smoothScroll && !reducedMotion ? smoothScrollMilliseconds : 0,
  };
}
