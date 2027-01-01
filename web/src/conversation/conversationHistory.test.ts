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

// manyIds は、画面が持つ項目の上限（1500件）を超える数の項目である。
const manyIds = Array.from({ length: 1600 }, (_, index) => `m${index}`);

describe("上限を超える会話", () => {
  it("終わりの部分だけで上限を超えるとき、次の終わりの部分が届いても、その部分を全部持ち続ける", () => {
    const held = withNewestPart(null, part(manyIds, { earlier: true, cursor: "100" }));
    const grown = withNewestPart(held, part([...manyIds, "last"], { earlier: true, cursor: "100", revision: "r2" }));
    expect(ids(grown)).toEqual([...manyIds, "last"]);
    // 記録が伸び、エンジンの答える部分は2つ目から始まるようになった。
    const moved = [...manyIds.slice(1), "last", "later"];
    expect(ids(withNewestPart(grown, part(moved, { earlier: true, cursor: "200", revision: "r3" })))).toEqual(moved);
  });

  it("終わりの部分が上限より短ければ、超えた分を始めの側から落とし、その先は読み足せない", () => {
    const held = withEarlierPart(withNewestPart(null, part(["c", "d"], { earlier: true, cursor: "200" })), part(manyIds.slice(0, 1498), { earlier: true, cursor: "100" }));
    const next = withNewestPart(held, part(["c", "d", "e"], { earlier: true, cursor: "200", revision: "r2" }));
    expect(next.entries).toHaveLength(1500);
    expect(ids(next).slice(0, 1)).toEqual(["m1"]);
    expect(next).toMatchObject({ earlier: true, cursor: undefined });
  });

  it("上限を超えて持っている会話に前の部分を読み足しても、持っている項目を落とさない", () => {
    const held = withNewestPart(null, part(manyIds, { earlier: true, cursor: "100" }));
    expect(ids(withEarlierPart(held, part(["a", "b"], { earlier: false })))).toEqual(manyIds);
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
