import type { ConversationToolCall } from "./conversationBlocks";

// summaryStartsDetail は、Summary が Detail の最初の行（長ければその始め）を言っているだけかを返す。エンジンは、
// Summary の1行に収まらない値（いくつもの行のコマンド、長い場所）の全体を Detail に入れる。
export function summaryStartsDetail(call: Pick<ConversationToolCall, "summary" | "detail" | "detailKind">): boolean {
  if (call.detailKind !== "plain") return false;
  const firstLine = call.detail.trimStart().split("\n", 1)[0] ?? "";
  return firstLine === call.summary || (call.summary.endsWith("…") && firstLine.startsWith(call.summary.slice(0, -1)));
}

// toolCallTarget は、呼び出しが何に対するものか（コマンド、書く場所、URL）の全体を返す。書く中身や差分は含めない。
export function toolCallTarget(call: ConversationToolCall): string {
  return summaryStartsDetail(call) ? call.detail : call.summary;
}
