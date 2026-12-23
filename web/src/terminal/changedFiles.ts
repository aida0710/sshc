import type { ConversationChangedLines, ConversationEntry } from "../conversation/conversationBlocks";

// ChangedFile は、会話の中で Claude Code が書き換えたファイルである。lines は、増えた行と減った行の数の合計で、
// 数えられない書き換え（NotebookEdit）しか無ければ undefined。
export type ChangedFile = { path: string; lines: ConversationChangedLines | undefined };

// changedFilesOf は、会話の項目から、書き換え終えたファイルを、最後に書き換えたものを上にして返す。失敗した呼び出しと、
// 許可を待っている呼び出しは、まだ何も書き換えていないので数えない。
export function changedFilesOf(entries: readonly ConversationEntry[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const { tool } of entries) {
    if (tool?.fileChange === undefined || tool.state !== "finished") continue;
    const { path, lines } = tool.fileChange;
    const before = files.get(path);
    // Map は入れた順に並ぶので、入れ直して、最後に書き換えた順にする。
    files.delete(path);
    files.set(path, { path, lines: addedLines(before?.lines, lines) });
  }
  return [...files.values()].reverse();
}

function addedLines(before: ConversationChangedLines | undefined, more: ConversationChangedLines | undefined): ConversationChangedLines | undefined {
  if (before === undefined) return more;
  if (more === undefined) return before;
  return { added: before.added + more.added, removed: before.removed + more.removed };
}
