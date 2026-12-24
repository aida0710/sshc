import type { components } from "../api/schema";
import { conversationLookOf, type ConversationLook } from "../conversation/conversationLook";
import { conversationViewOf, defaultConversationTint, type ConversationView } from "../conversation/conversationView";
import { defaultBrowserScrollbackLines } from "./browserScrollback";
import { defaultFontSize } from "./fontSize";
import { programBackgroundFillOf, type ProgramBackgroundFill } from "./programBackground";
import { terminalDisplayOf, type TerminalDisplay } from "./terminalDisplay";
import { terminalIdentityOf, type TerminalIdentity } from "./terminalIdentity";
import { terminalOperationOf, type TerminalOperation } from "./terminalOperation";
import { terminalSwitchesOf, type TerminalSwitches } from "./terminalSwitches";

// ResolvedTerminalSettings は、画面が読むプリセットのターミナルの設定のうち、ターミナル1つを描くのに使うものを、
// 書いていない項目を既定で埋めて持つ。接続先ごとに変わる見た目（appearance.ts、terminalLook.ts）は含めない。
// オンとオフには、sshcエンジンだけが読む3つ（terminalSwitches.ts）も入る。画面はその3つを使わない。
export type ResolvedTerminalSettings = TerminalSwitches & {
  readonly fontSize: number;
  readonly browserScrollbackLines: number;
  // conversationView は、Claude Code が動いているターミナルを、初めにどの形で出すか。
  readonly conversationView: ConversationView;
  // conversationTint は、チャットの背景の画像にかぶせる濃さ（%）。
  readonly conversationTint: number;
  // conversationBackgroundImage は、チャットの後ろに出す画像の名前（このマシンのライブラリ）。空ならターミナルの背景の
  // 画像を出す。
  readonly conversationBackgroundImage: string;
  // conversationBackgroundColor は、チャットの地の色（#rrggbb）。空なら画面のテーマの地の色。
  readonly conversationBackgroundColor: string;
  readonly conversationLook: ConversationLook;
  // programBackgroundFill は、プログラムが塗った背景色を余白にも使うか。
  readonly programBackgroundFill: ProgramBackgroundFill;
  // terminalIdentity は、中のプログラムに伝えるターミナルの名前。
  readonly terminalIdentity: TerminalIdentity;
  readonly operation: TerminalOperation;
  readonly display: TerminalDisplay;
};

export function resolveTerminalSettings(settings: components["schemas"]["EmbeddedTerminal"]): ResolvedTerminalSettings {
  return {
    ...terminalSwitchesOf(settings),
    fontSize: settings.fontSize ?? defaultFontSize,
    browserScrollbackLines: settings.browserScrollbackLines ?? defaultBrowserScrollbackLines,
    conversationView: conversationViewOf(settings),
    conversationTint: settings.conversationTint ?? defaultConversationTint,
    conversationBackgroundImage: settings.conversationBackgroundImage ?? "",
    conversationBackgroundColor: settings.conversationBackgroundColor ?? "",
    conversationLook: conversationLookOf(settings),
    programBackgroundFill: programBackgroundFillOf(settings),
    terminalIdentity: terminalIdentityOf(settings),
    operation: terminalOperationOf(settings),
    display: terminalDisplayOf(settings),
  };
}
