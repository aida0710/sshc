import { describe, expect, it } from "vitest";
import { shownConversationView } from "./conversationView";
import { withConversationView } from "./savedConversationView";

describe("withConversationView", () => {
  it("選んだ表示を、プリセットのターミナルの設定に入れる", () => {
    expect(withConversationView({ id: "default", terminal: { fontSize: 14 } }, "split")).toEqual({ id: "default", terminal: { fontSize: 14, conversationView: "split" } });
  });

  it("既定のターミナルだけは書かず、ほかの設定は残す", () => {
    expect(withConversationView({ id: "default", terminal: { fontSize: 14, conversationView: "conversation" } }, "terminal")).toEqual({ id: "default", terminal: { fontSize: 14 } });
  });
});

describe("shownConversationView", () => {
  it("横並びを選んでいて並べる幅が無いときは、ターミナルを出す", () => {
    expect(shownConversationView("split", false)).toBe("terminal");
    expect(shownConversationView("split", true)).toBe("split");
    expect(shownConversationView("conversation", false)).toBe("conversation");
  });
});
