import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useNewEntries } from "./useNewEntries";

function watching(first: string[]) {
  const hook = renderHook(({ ids }) => useNewEntries(ids), { initialProps: { ids: first } });
  return {
    show: (ids: string[]) => hook.rerender({ ids }),
    newOf: (ids: string[]) => ids.filter((id) => hook.result.current(id)),
  };
}

describe("useNewEntries", () => {
  it("開いたときからある項目は、新しい項目にしない", () => {
    expect(watching(["a", "b"]).newOf(["a", "b"])).toEqual([]);
  });

  it("見ているあいだに終わりへ足された項目を、新しい項目とする", () => {
    const conversation = watching(["a", "b"]);
    conversation.show(["a", "b", "c"]);
    expect(conversation.newOf(["a", "b", "c"])).toEqual(["c"]);
    // 次の項目が来ても、前に足された項目の動きをやり直させない（クラスが外れて付き直さない）。
    conversation.show(["a", "b", "c", "d"]);
    expect(conversation.newOf(["a", "b", "c", "d"])).toEqual(["c", "d"]);
  });

  it("前の部分を読み足したときの項目は、新しい項目にしない", () => {
    const conversation = watching(["c", "d"]);
    conversation.show(["a", "b", "c", "d"]);
    expect(conversation.newOf(["a", "b", "c", "d"])).toEqual([]);
  });

  it("別の会話に替わったときの項目は、新しい項目にしない", () => {
    const conversation = watching(["a"]);
    conversation.show(["a", "b"]);
    conversation.show(["x", "y"]);
    expect(conversation.newOf(["x", "y"])).toEqual([]);
  });
});
