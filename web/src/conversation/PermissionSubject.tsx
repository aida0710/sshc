import type { ConversationToolCall } from "./conversationBlocks";
import { ToolCallDetail } from "./ToolCallDetail";

const inputBlock = "mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";

// summaryStartsDetail は、Summary が Detail の最初の行（長ければその始め）を言っているだけかを返す。エンジンは、
// Summary の1行に収まらないコマンドの全体を Detail に入れる。そのときに同じ行を2度出さない。
function summaryStartsDetail(call: ConversationToolCall): boolean {
  if (call.detailKind !== "plain") return false;
  const firstLine = call.detail.trimStart().split("\n", 1)[0] ?? "";
  return firstLine === call.summary || (call.summary.endsWith("…") && firstLine.startsWith(call.summary.slice(0, -1)));
}

// PermissionSubject は、許可を求められているものである。会話の記録の呼び出しがあれば、何に対する呼び出しか（書く
// 場所など）と、何をするか（書く中身、差分）の両方を出す。片方だけでは、何を許可するのかが分からない。呼び出しが
// 無ければ、Claude Code が報告した文（message）を出す。
export function PermissionSubject({ call, message }: { call: ConversationToolCall | null; message: string }) {
  if (call === null) return <pre className={inputBlock}>{message}</pre>;
  if (call.detail === "") return <pre className={inputBlock}>{call.summary}</pre>;
  return (
    <>
      {call.summary === "" || summaryStartsDetail(call) ? null : <p className="mt-2 break-all font-mono text-xs text-notice-ink">{call.summary}</p>}
      <ToolCallDetail detail={call.detail} kind={call.detailKind} className={inputBlock} />
    </>
  );
}
