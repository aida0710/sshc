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

describe("チャットの背景の設定", () => {
  it("既定は、背景を出し、濃さを決めない", () => {
    expect(draftOf({}).conversationBackground).toBe(true);
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationBackground");
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationTint");
  });

  it("出さないことと、選んだ濃さは、保存した設定に入る", () => {
    const saved = settingsOf({ ...draftOf({}), conversationBackground: false, conversationTint: 65 });
    expect(saved).toMatchObject({ conversationBackground: false, conversationTint: 65 });
    expect(draftOf(saved)).toMatchObject({ conversationBackground: false, conversationTint: 65 });
  });
});
