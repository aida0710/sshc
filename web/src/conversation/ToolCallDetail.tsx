import type { ConversationToolCall } from "./conversationBlocks";
import { DiffLines } from "./DiffLines";

// ToolCallDetail は、道具の呼び出しの入力（Detail）を描く。差分は、足す行と消す行に色を付ける。
export function ToolCallDetail({ detail, kind, className }: { detail: string; kind: ConversationToolCall["detailKind"]; className: string }) {
  return <pre className={className}>{kind === "diff" ? <DiffLines text={detail} /> : detail}</pre>;
}
