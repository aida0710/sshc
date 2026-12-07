import { describe, expect, it } from "vitest";
import { conversationBackgroundOf } from "./conversationBackground";

describe("チャットの後ろに出すもの", () => {
  it("画像も色も無ければ、何も出さない", () => {
    expect(conversationBackgroundOf({ imageURL: "", tint: 80, color: "" })).toBeUndefined();
  });

  it("色だけを選ぶと、画像なしでその色を地にする", () => {
    expect(conversationBackgroundOf({ imageURL: "", tint: 80, color: "#1c2b3a" })).toEqual({ imageURL: null, tint: 80, color: "#1c2b3a" });
  });

  it("画像だけがあると、画像を出し、地は画面のテーマの色のままにする", () => {
    expect(conversationBackgroundOf({ imageURL: "data:image/png;base64,AA==", tint: 65, color: "" })).toEqual({ imageURL: "data:image/png;base64,AA==", tint: 65, color: null });
  });
});
