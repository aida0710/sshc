import type { components } from "../api/schema";
import { differencesFrom, withDefaults } from "./settingsDefaults";
import type { TerminalDisplay } from "./terminalDisplay";
import type { TerminalOperation } from "./terminalOperation";

type StoredTerminal = components["schemas"]["EmbeddedTerminal"];
type SwitchName = { [Name in keyof StoredTerminal]-?: NonNullable<StoredTerminal[Name]> extends boolean ? Name : never }[keyof StoredTerminal];

// TerminalSwitches は、プリセットのターミナルの設定のうち、オンとオフで選ぶものである（操作と表示の設定は、
// terminalOperation.ts と terminalDisplay.ts が持つ）。名前は api/openapi.yaml から取るので、設定を足すと、既定を
// standardTerminalSwitches に書くまで型検査が通らない。
export type TerminalSwitches = Readonly<Record<Exclude<SwitchName, keyof TerminalOperation | keyof TerminalDisplay>, boolean>>;

// standardTerminalSwitches は、画面が使う既定である。設定の画面、保存する形、ターミナルのどれも、ここから読む。
const standardTerminalSwitches: TerminalSwitches = {
  copyOnSelect: true,
  rightClickPaste: true,
  webgl: true,
  jisYenBackslash: false,
  // composerEnterSends は、スマホの入力欄で Enter が送るか（そうでなければ改行する）。
  composerEnterSends: false,
  // conversationEnterSends は、PC のチャットの入力欄で Enter が送るか（そうでなければ Enter は改行し、Shift+Enter が送る）。
  conversationEnterSends: true,
  // conversationAutoLoadEarlier は、チャットを始めの側までさかのぼったとき、前の発言を自動で読み込むか。
  conversationAutoLoadEarlier: true,
  // conversationBackground は、チャットの後ろに背景の画像を出すか。
  conversationBackground: true,
  // ligatures は、-> や != のような並びを、フォントの合字で描くか。
  ligatures: false,
  // statusLine は、プログラムが出す VT320 のステータス行（statusLine.ts）を出すか。オフのときは、そこに書かれたものも
  // 画面に出さない。
  statusLine: true,
  // シェル統合（OSC 133）があるときの、各コマンドの左の印（commandGutter.ts）、出力をスクロールしているあいだ上に
  // 出しておくコマンド、スクロールバーの印。
  commandMarks: true,
  stickyCommand: true,
  commandScrollbarMarks: true,
  // programBackgroundHeader は、プログラムが塗った背景色を余白に使っているあいだ、PC のヘッダーも同じ色にするか。
  programBackgroundHeader: true,
  // 残りの3つは、sshcエンジンが読む設定である。書いていないときの動きはエンジンが決めるので、エンジンの既定
  // （internal/application/terminal.go）と同じ値にする。
  runningCommandTitle: true,
  // preferGeneratedTitle は、シェルが送った名前より「プログラム ~/フォルダ」を先に出すか。
  preferGeneratedTitle: true,
  // restartPrograms は、開き直すときに、前のシェルの Claude Code を同じ会話で起動し直すかを選ばせるか。
  restartPrograms: true,
};

export function terminalSwitchesOf(settings: StoredTerminal): TerminalSwitches {
  return withDefaults(standardTerminalSwitches, settings);
}

// storedSwitches は、switches のうち既定と違う項目だけを、保存する形で返す。
export function storedSwitches(switches: TerminalSwitches): Partial<TerminalSwitches> {
  return differencesFrom(standardTerminalSwitches, switches);
}
