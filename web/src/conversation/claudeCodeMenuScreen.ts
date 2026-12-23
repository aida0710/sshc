import { claudeCodePermissionOptions } from "./claudeCodePermissionScreen";
import { isClaudeCodeInputShown } from "./claudeCodeInputDraft";
import type { ScreenCell } from "./terminalScreen";

// menuRule は、Claude Code が、ユーザーの開いたメニュー（/model、/resume など）の上に引く線である。前のバージョンは、線の
// 右の端に別の表示を重ねる（2.1.318 で確認）。
const menuRule = /^▔{3}/u;

// isClaudeCodeMenuShown は、ターミナルの画面に、ユーザーがコマンドで開いた Claude Code のメニューが出ているかを返す。
// メニューが出ているあいだ、入力欄は無い。計画の確認も同じ線の下に出るので、除く。
export function isClaudeCodeMenuShown(rows: readonly (readonly ScreenCell[])[]): boolean {
  const text = rows.map((row) => row.map((cell) => cell.text).join("").trimEnd());
  if (!text.some((row) => menuRule.test(row)) || isClaudeCodeInputShown(rows)) return false;
  return claudeCodePermissionOptions(text.join("\n"), Math.max(...rows.map((row) => row.length))) === null;
}
