import { describe, expect, it } from "vitest";
import { sessionOfNotificationTag, terminalNotificationTag } from "./notificationTags";

describe("terminal notification tags", () => {
  it("ターミナルの通知のtagから、セッションと、それが動いているエンジンを取り出せる", () => {
    const here = { runTarget: null, sessionId: "abc123" };
    const onMirage = { runTarget: "mirage", sessionId: "abc123" };
    expect(sessionOfNotificationTag(terminalNotificationTag(here))).toEqual(here);
    expect(sessionOfNotificationTag(terminalNotificationTag(onMirage))).toEqual(onMirage);
  });

  it("ターミナル以外の通知のtagからは取り出さない", () => {
    expect(sessionOfNotificationTag("sshc-notification-permission")).toBeNull();
    expect(sessionOfNotificationTag("sshc-transfer-1")).toBeNull();
    expect(sessionOfNotificationTag("sshc-terminal-")).toBeNull();
  });
});
