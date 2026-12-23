import { describe, expect, it } from "vitest";
import type { ConversationToolCall, IdentifiedToolCall } from "./conversationBlocks";
import { ranToolNames, toolCallRuns } from "./toolCallRuns";

function identified(id: string, name: string, more: Partial<ConversationToolCall> = {}): IdentifiedToolCall {
  return { id, images: [], call: { name, summary: "", detail: "", detailKind: "plain", output: "", state: "finished", ...more } };
}

const edited = { fileChange: { path: "/work/pelican/order.go", lines: { added: 1, removed: 1 } } };
const idsOf = (calls: IdentifiedToolCall[]) => toolCallRuns(calls).map((run) => run.calls.map(({ id }) => id));

describe("toolCallRuns", () => {
  it("調べただけの呼び出しは、続いた分を1行にまとめる", () => {
    expect(idsOf([identified("a", "Read"), identified("b", "Grep"), identified("c", "Read")])).toEqual([["a", "b", "c"]]);
  });

  it("ファイルを書き換えた呼び出し・失敗・実行中は、まとめずに1件ずつ残す", () => {
    expect(idsOf([
      identified("a", "Read"), identified("b", "Read"),
      identified("c", "Edit", edited), identified("d", "Write", edited),
      identified("e", "Bash", { state: "errored" }),
      identified("f", "Grep"),
      identified("g", "Bash", { state: "pending" }),
    ])).toEqual([["a", "b"], ["c"], ["d"], ["e"], ["f"], ["g"]]);
  });

  it("まとまりの番号は、あとから呼び出しが続いても変わらない", () => {
    const calls = [identified("a", "Read"), identified("b", "Grep")];
    expect(toolCallRuns(calls.slice(0, 1))[0]?.id).toBe(toolCallRuns(calls)[0]?.id);
  });
});

describe("ranToolNames", () => {
  it("同じ名前は1度だけ、呼んだ順に出す", () => {
    expect(ranToolNames([identified("a", "Grep"), identified("b", "Read"), identified("c", "Grep")])).toEqual(["Grep", "Read"]);
  });
});
