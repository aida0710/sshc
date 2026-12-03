import type { ConversationToolCall } from "./conversationBlocks";
import { toolCallTarget } from "./toolCallTarget";

// permissionReport は、Claude Code が許可を求めるときに状態の報告に付ける文の形である（2.1.335 で確認）。対象は
// 呼び出しの command、file_path、url のどれかで、空白をまとめて1つにし、長ければ「…」で切ってある。道具の名前は
// 画面に出す名前（Edit は Update など）なので、呼び出しの名前とは比べられない。
const permissionReport = /^approve [^:]+: (.+)$/u;

// reportContradictsCall は、Claude Code が報告した許可の対象が、記録の呼び出しの対象と違うかを返す。報告が
// 対象を言わないとき（MCP のツールなど）は、確かめられないので false を返す。書く中身とは比べない。中身は、
// 別の呼び出しの対象と同じ文で始めることができる。
export function reportContradictsCall(message: string, call: ConversationToolCall): boolean {
  const reported = permissionReport.exec(message)?.[1];
  if (reported === undefined) return false;
  // 切った印の「…」は対象に無い。
  return !reportedForm(toolCallTarget(call)).startsWith(reported.replace(/…$/u, ""));
}

// reportedForm は、入力を、sshc エンジンが渡す報告の文と同じ形にする。Claude Code は空白をまとめ、エンジンは
// 書式の文字を除く（internal/terminal/osc.go の cleanDisplayText）。
function reportedForm(input: string): string {
  return input.replace(/\s+/gu, " ").trim().normalize("NFC").replace(/\p{Cf}/gu, "").trim();
}
