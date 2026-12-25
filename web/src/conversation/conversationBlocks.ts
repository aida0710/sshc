import type { components } from "../api/schema";
import { reportContradictsCall } from "./permissionReport";

export type Conversation = components["schemas"]["TerminalConversation"];
export type ConversationEntry = components["schemas"]["TerminalConversationEntry"];
export type ConversationToolCall = components["schemas"]["TerminalConversationToolCall"];
export type ConversationQuestion = components["schemas"]["TerminalConversationQuestion"];

export type ConversationChangedLines = components["schemas"]["TerminalConversationChangedLines"];

export type ConversationImage = components["schemas"]["TerminalConversationImage"];

// IdentifiedToolCall は、道具の呼び出しと、その項目の番号、結果に入っていた画像である。
export type IdentifiedToolCall = { id: string; call: ConversationToolCall; images: readonly ConversationImage[] };

// ConversationBlock は、画面に並べる会話のまとまりである。続けて呼んだ道具は1つのまとまりになる。
// error は、Claude Code が知らせた API のエラーである。stopped は、ユーザーが作業を止めた所である。答え終わった質問
// （answers）は、道具の呼び出しだが、閉じずに出すので別のまとまりにする。
export type ConversationBlock =
  | { kind: "prompt" | "reply"; id: string; text: string; images: readonly ConversationImage[] }
  | { kind: "error"; id: string; text: string }
  | { kind: "stopped"; id: string }
  | { kind: "answers"; id: string; questions: readonly ConversationQuestion[] }
  | { kind: "tools"; id: string; calls: IdentifiedToolCall[] };

// stopMark は、ユーザーが作業を止めたときに、Claude Code が会話の記録に書く印である（ツールの実行中に止めたときは
// [Request interrupted by user for tool use]）。sshcエンジンは、会話の答えの形を変えないように、印を発言の項目の
// まま返す。
const stopMark = /^\[Request interrupted by user[^\]\n]*\]$/u;

// isStopMark は、項目が、ユーザーの発言ではなく、作業を止めた印かを返す。
export function isStopMark(entry: ConversationEntry): boolean {
  return entry.kind === "prompt" && stopMark.test(entry.text ?? "");
}

// conversationBlocks は、会話の項目を、画面に並べるまとまりにする。
export function conversationBlocks(entries: readonly ConversationEntry[]): ConversationBlock[] {
  const blocks: ConversationBlock[] = [];
  for (const entry of entries) {
    if (entry.tool === undefined) {
      if (isStopMark(entry)) blocks.push({ kind: "stopped", id: entry.id });
      else if (entry.apiError === true) blocks.push({ kind: "error", id: entry.id, text: entry.text ?? "" });
      else if (entry.kind !== "tool") blocks.push({ kind: entry.kind, id: entry.id, text: entry.text ?? "", images: entry.images ?? [] });
      continue;
    }
    const questions = entry.tool.questions;
    if (questions?.some((question) => question.answer !== undefined)) {
      blocks.push({ kind: "answers", id: entry.id, questions });
      continue;
    }
    const last = blocks.at(-1);
    const call = { id: entry.id, call: entry.tool, images: entry.images ?? [] };
    if (last?.kind === "tools") last.calls.push(call);
    else blocks.push({ kind: "tools", id: entry.id, calls: [call] });
  }
  return blocks;
}

// 補助のエージェントを動かす道具の名前。その中の道具の呼び出しは会話に出ないので、エージェントが結果を
// 待っているあいだの確認は、何についてのものか分からない。
const agentTools = new Set(["Agent", "Task"]);

// awaitedToolCall は、Claude Code が許可や答えを待っているときに、何を待っているかが1つに決まる場合だけ、
// その道具の呼び出しを返す。会話の最後の呼び出しが結果を待っていて、続けて呼んだほかの呼び出しがどれも
// 終わっているときである。同時に呼んだ道具がいくつも結果を待っているとき、補助のエージェントが動いているときは、
// 確認がどれについてのものかを記録から決められないので null を返す。違うコマンドを見せて許可を押させないため。
//
// message は、Claude Code が状態の報告に付けた文である。記録は報告より遅れて読むので、記録の最後の呼び出しが、
// 許可を求めている呼び出しの前のもののままのことがある。報告が言う許可の対象と違う呼び出しも返さない。
export function awaitedToolCall(entries: readonly ConversationEntry[], message: string): ConversationToolCall | null {
  const last = entries.at(-1)?.tool;
  if (last === undefined || last.state !== "pending" || agentTools.has(last.name)) return null;
  for (let index = entries.length - 2; index >= 0; index -= 1) {
    const earlier = entries[index]?.tool;
    if (earlier === undefined) break;
    if (earlier.state === "pending") return null;
  }
  return reportContradictsCall(message, last) ? null : last;
}
