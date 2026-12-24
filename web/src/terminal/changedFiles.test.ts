import { describe, expect, it } from "vitest";
import type { ConversationEntry, ConversationToolCall } from "../conversation/conversationBlocks";
import { changedFilesOf } from "./changedFiles";

function edited(id: string, path: string, more: { lines?: { added: number; removed: number }; state?: ConversationToolCall["state"] } = {}): ConversationEntry {
  const fileChange = more.lines === undefined ? { path } : { path, lines: more.lines };
  return { id, kind: "tool", tool: { name: "Edit", summary: path, detail: "", detailKind: "plain", output: "", state: more.state ?? "finished", fileChange } };
}

describe("changedFilesOf", () => {
  it("同じファイルの書き換えは1行にまとめ、行数を足し合わせる", () => {
    expect(changedFilesOf([
      edited("a", "/work/order.go", { lines: { added: 3, removed: 1 } }),
      edited("b", "/work/order.go", { lines: { added: 2, removed: 4 } }),
    ])).toEqual([{ path: "/work/order.go", lines: { added: 5, removed: 5 } }]);
  });

  it("最後に書き換えたファイルが上に来る", () => {
    const paths = changedFilesOf([edited("a", "/work/a.go"), edited("b", "/work/b.go"), edited("c", "/work/a.go")]).map(({ path }) => path);
    expect(paths).toEqual(["/work/a.go", "/work/b.go"]);
  });

  it("失敗した書き換えと、許可を待っている書き換えは数えない", () => {
    expect(changedFilesOf([edited("a", "/work/a.go", { state: "errored" }), edited("b", "/work/b.go", { state: "pending" })])).toEqual([]);
  });

  it("行数を数えられない書き換えは、ファイルだけを出し、数えられた分を消さない", () => {
    expect(changedFilesOf([edited("a", "/work/a.ipynb")])).toEqual([{ path: "/work/a.ipynb", lines: undefined }]);
    expect(changedFilesOf([edited("a", "/work/a.ipynb", { lines: { added: 1, removed: 0 } }), edited("b", "/work/a.ipynb")]))
      .toEqual([{ path: "/work/a.ipynb", lines: { added: 1, removed: 0 } }]);
  });
});
