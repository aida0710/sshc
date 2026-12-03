import { describe, expect, it } from "vitest";
import { draftOf, settingsOf } from "./terminalSettingsDraft";

describe("Claude Code の表示の設定", () => {
  it("選んだ形は保存した設定に入り、読み直すと同じ形になる", () => {
    const saved = settingsOf({ ...draftOf({}), conversationView: "split" });
    expect(saved.conversationView).toBe("split");
    expect(draftOf(saved).conversationView).toBe("split");
  });

  it("既定のターミナルだけは、保存した設定に書かない", () => {
    expect(draftOf({}).conversationView).toBe("terminal");
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationView");
  });
});
