import type { ConversationToolCall } from "./conversationBlocks";

function diffLineColor(line: string): string {
  if (line.startsWith("+")) return "text-live";
  if (line.startsWith("-")) return "text-danger";
  return "";
}

// ToolCallDetail は、道具の呼び出しの入力（Detail）を描く。差分は、足す行と消す行に色を付ける。
export function ToolCallDetail({ detail, kind, className }: { detail: string; kind: ConversationToolCall["detailKind"]; className: string }) {
  if (kind !== "diff") return <pre className={className}>{detail}</pre>;
  return (
    <pre className={className}>
      {detail.split("\n").map((line, index) => <div key={index} className={diffLineColor(line)}>{line}</div>)}
    </pre>
  );
}
