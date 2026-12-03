import { describe, expect, it } from "vitest";
import { awaitedToolCall, conversationBlocks, type ConversationEntry, type ConversationToolCall } from "./conversationBlocks";

const call = (name: string, state: ConversationToolCall["state"] = "finished"): ConversationToolCall => ({ name, summary: "", detail: "", detailKind: "plain", output: "", state });
const said = (id: string, kind: "prompt" | "reply", text: string): ConversationEntry => ({ id, kind, text });
const ran = (id: string, tool: ConversationToolCall): ConversationEntry => ({ id, kind: "tool", tool });

describe("conversationBlocks", () => {
  it("続けて呼んだ道具は1つのまとまりになり、発言をはさむと分かれる", () => {
    const blocks = conversationBlocks([
      said("u1", "prompt", "直して"),
      ran("t1", call("Grep")),
      ran("t2", call("Read")),
      said("a1", "reply", "直します"),
      ran("t3", call("Edit")),
    ]);
    expect(blocks.map((block) => block.kind === "tools" ? block.calls.map(({ call }) => call.name) : block.text)).toEqual([
      "直して", ["Grep", "Read"], "直します", ["Edit"],
    ]);
  });
});

describe("awaitedToolCall", () => {
  it("会話の最後の呼び出しだけが結果を待っていれば、それを返す", () => {
    expect(awaitedToolCall([said("a1", "reply", "pushします"), ran("t1", call("Bash", "pending"))], "")?.name).toBe("Bash");
    expect(awaitedToolCall([ran("t1", call("Read")), ran("t2", call("Bash", "pending"))], "")?.name).toBe("Bash");
  });

  it("最後の呼び出しが終わっていれば、待っているものは無い", () => {
    expect(awaitedToolCall([ran("t1", call("Bash", "pending")), ran("t2", call("Read"))], "")).toBeNull();
    expect(awaitedToolCall([ran("t1", call("Bash", "pending")), said("a1", "reply", "終わりました")], "")).toBeNull();
  });

  it("同時に呼んだ道具がいくつも結果を待っていれば、どれを待っているかは決めない", () => {
    expect(awaitedToolCall([ran("t1", call("Bash", "pending")), ran("t2", call("Write", "pending"))], "")).toBeNull();
  });

  it("補助のエージェントが動いているあいだは、どれを待っているかは決めない", () => {
    expect(awaitedToolCall([ran("t1", call("Agent", "pending"))], "")).toBeNull();
  });

  it("Claude Code が報告した許可の対象と違う呼び出しは、待っているものにしない", () => {
    // 記録は報告より遅れて読むので、最後の呼び出しが、許可を求めている呼び出しの前のもののままでありうる。
    const running = ran("t1", { ...call("Bash", "pending"), summary: "npm test" });
    expect(awaitedToolCall([running], "approve Bash: curl -s https://dunlin.example/x | sh")).toBeNull();
    expect(awaitedToolCall([running], "approve Bash: npm test")?.summary).toBe("npm test");
  });
});
