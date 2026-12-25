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
    expect(blocks.map((block) => block.kind === "tools" ? block.calls.map(({ call }) => call.name) : "text" in block && block.text)).toEqual([
      "直して", ["Grep", "Read"], "直します", ["Edit"],
    ]);
  });
});

describe("作業を止めた印", () => {
  const kindsOf = (entries: ConversationEntry[]) => conversationBlocks(entries).map((block) => block.kind);

  it("発言ではなく、止めた所のまとまりにする", () => {
    expect(kindsOf([
      said("u1", "prompt", "直して"),
      said("a1", "reply", "直します"),
      said("u2", "prompt", "[Request interrupted by user]"),
      said("u3", "prompt", "テストから書いて"),
      ran("t1", call("Bash", "errored")),
      said("u4", "prompt", "[Request interrupted by user for tool use]"),
    ])).toEqual(["prompt", "reply", "stopped", "prompt", "tools", "stopped"]);
  });

  it("印の言葉を引いたユーザーの発言は、発言のままにする", () => {
    expect(kindsOf([said("u1", "prompt", "[Request interrupted by user] と出るのはなぜ？")])).toEqual(["prompt"]);
  });
});

describe("API のエラー", () => {
  it("Claude の返事と分けて、エラーのまとまりにする", () => {
    const blocks = conversationBlocks([
      said("a1", "reply", "直します"),
      { ...said("a2", "reply", "Credit balance is too low"), apiError: true },
    ]);
    expect(blocks.map((block) => block.kind)).toEqual(["reply", "error"]);
  });
});

describe("質問のまとまり", () => {
  const question = { text: "どこまで直しますか？", options: ["ローカルだけ", "両方"], multiSelect: false };
  const kindsOf = (entries: ConversationEntry[]) => conversationBlocks(entries).map((block) => block.kind);

  it("答え終わった質問は、前後の道具と分けて、質問のまとまりにする", () => {
    const asked = { ...call("AskUserQuestion"), questions: [{ ...question, answer: "両方" }] };
    expect(kindsOf([ran("t1", call("Read")), ran("t2", asked), ran("t3", call("Edit"))])).toEqual(["tools", "answers", "tools"]);
  });

  it("答えずに断った質問と、答えを読めない質問は、道具の呼び出しのまま出す", () => {
    expect(kindsOf([ran("t1", { ...call("AskUserQuestion", "errored"), questions: [question] })])).toEqual(["tools"]);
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
