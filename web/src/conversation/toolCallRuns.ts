import type { ConversationToolCall, IdentifiedToolCall } from "./conversationBlocks";

// ToolCallRun は、PC のチャットで1行にする道具の呼び出しである。いつも見せる呼び出しは1件ずつ、ほかの終わった
// 呼び出しは、続いた分をまとめて1行にする。
export type ToolCallRun = { id: string; calls: IdentifiedToolCall[] };

// staysInView は、まとめずにいつも見せる呼び出しである。ファイルを書き換えたもの、失敗したもの、まだ終わっていない
// もの。調べただけの呼び出し（Read、Grep など）は、終わればユーザーが見返すことが少ない。
export function staysInView(call: ConversationToolCall): boolean {
  return call.fileChange !== undefined || call.state !== "finished";
}

// toolCallRuns は、続けて呼んだ道具を行に分ける。
export function toolCallRuns(calls: readonly IdentifiedToolCall[]): ToolCallRun[] {
  const runs: ToolCallRun[] = [];
  let previousFolds = false;
  for (const identified of calls) {
    const folds = !staysInView(identified.call);
    const last = runs.at(-1);
    if (folds && previousFolds && last !== undefined) last.calls.push(identified);
    else runs.push({ id: identified.id, calls: [identified] });
    previousFolds = folds;
  }
  return runs;
}

// ranToolNames は、まとめた行に出す道具の名前である。同じ名前は1度だけ、呼んだ順に出す。
export function ranToolNames(calls: readonly IdentifiedToolCall[]): string[] {
  return [...new Set(calls.map(({ call }) => call.name))];
}
