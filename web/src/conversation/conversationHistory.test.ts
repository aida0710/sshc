import { describe, expect, it } from "vitest";
import type { Conversation, ConversationEntry } from "./conversationBlocks";
import { withEarlierPart, withNewestPart } from "./conversationHistory";

const said = (id: string): ConversationEntry => ({ id, kind: "prompt", text: id });
const part = (ids: string[], more: Partial<Conversation> = {}): Conversation => ({ revision: "r", unchanged: false, earlier: false, entries: ids.map(said), queued: [], ...more });
const ids = (history: { entries: ConversationEntry[] }) => history.entries.map((entry) => entry.id);

describe("withNewestPart", () => {
  it("終わりの部分が進んでも、前に読んだ発言を持ち続ける", () => {
    const held = withNewestPart(null, part(["a", "b", "c"], { earlier: true, cursor: "100" }));
    // 記録が伸び、エンジンの答える部分は b から始まるようになった。
    const next = withNewestPart(held, part(["b", "c", "d"], { earlier: true, cursor: "200", revision: "r2" }));
    expect(ids(next)).toEqual(["a", "b", "c", "d"]);
    expect(next.cursor).toBe("100");
    expect(next.revision).toBe("r2");
  });

  it("重なる発言が無ければ、別の会話として読み直す", () => {
    const held = withNewestPart(null, part(["a", "b"]));
    expect(ids(withNewestPart(held, part(["x", "y"])))).toEqual(["x", "y"]);
  });

  it("前の発言があるのに項目が1つも無い答えでは、持っている会話を残す", () => {
    const held = withNewestPart(null, part(["a", "b"], { earlier: true, cursor: "100" }));
    const next = withNewestPart(held, part([], { earlier: true, cursor: "900", revision: "r2", queued: ["c"] }));
    expect(ids(next)).toEqual(["a", "b"]);
    expect(next).toMatchObject({ cursor: "100", revision: "r2", queued: ["c"] });
  });

  it("前の発言も項目も無い答えでは、会話を空にする", () => {
    const held = withNewestPart(null, part(["a", "b"]));
    expect(ids(withNewestPart(held, part([])))).toEqual([]);
  });
});

describe("withEarlierPart", () => {
  it("前の部分を始めの側につなぎ、その先を読む位置に進める", () => {
    const held = withNewestPart(null, part(["c", "d"], { earlier: true, cursor: "200" }));
    const more = withEarlierPart(held, part(["a", "b"], { earlier: false }));
    expect(ids(more)).toEqual(["a", "b", "c", "d"]);
    expect(more.earlier).toBe(false);
    expect(more.cursor).toBeUndefined();
  });
});
