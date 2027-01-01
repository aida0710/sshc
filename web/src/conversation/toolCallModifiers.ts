import type { ConversationToolCall } from "./conversationBlocks";
import { summaryStartsDetail } from "./toolCallTarget";

// modifierLine は、呼び出しの動作を変える指定の1行である。エンジンが書く項目（internal/claudecode/tool_call_modifiers.go）
// だけを指定と読む。「項目: 値」の形なら何でも読むと、コマンドの終わりの行を指定と間違える。
const modifierLine = /^(?:(?:dangerouslyDisableSandbox|replace_all): true|(?:edit_mode|cell_id|path): .+)$/u;

const paragraphBreak = "\n\n";

// separateModifiers は、Detail を、入力（input）と、その後ろに続く動作を変える指定（modifiers）に分ける。エンジンが指定を
// 後ろに置くのは、Summary の1行に収まらない値（いくつもの行のコマンド、長い場所）の全体を Detail に入れるときだけなので、
// それ以外の Detail（書く中身、差分）は分けない。指定が無ければ、modifiers は "" になる。
export function separateModifiers(call: Pick<ConversationToolCall, "summary" | "detail" | "detailKind">): { input: string; modifiers: string } {
  const whole = { input: call.detail, modifiers: "" };
  if (!summaryStartsDetail(call)) return whole;
  const end = call.detail.lastIndexOf(paragraphBreak);
  if (end === -1) return whole;
  const lastParagraph = call.detail.slice(end + paragraphBreak.length);
  if (!lastParagraph.split("\n").every((line) => modifierLine.test(line))) return whole;
  return { input: call.detail.slice(0, end), modifiers: lastParagraph };
}
