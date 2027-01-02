import { describe, expect, it } from "vitest";
import { runTargetsOf } from "../api/runTargetNames";
import { sessionOfNotificationTag, terminalNotificationTag, terminalNotificationTags } from "./notificationTags";

describe("terminal notification tags", () => {
  it("ターミナルの通知のtagから、セッションと、それが動いているエンジンを取り出せる", () => {
    const here = { runTarget: null, sessionId: "abc123" };
    const onMirage = { runTarget: "mirage", sessionId: "abc123" };
    expect(sessionOfNotificationTag(terminalNotificationTag(here))).toEqual(here);
    expect(sessionOfNotificationTag(terminalNotificationTag(onMirage))).toEqual(onMirage);
  });

  it("接続名を変える前に出した通知のtagからも、同じリモートセッションのセッションを取り出せる", () => {
    const session = { runTarget: "r100", sessionId: "abc123" };
    runTargetsOf([{ alias: "r100" }]);
    const before = terminalNotificationTag(session);
    runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }]);

    expect(terminalNotificationTag(session)).toBe("sshc-terminal-abc123@mirage");
    expect(terminalNotificationTags(session)).toEqual([terminalNotificationTag(session), before]);
    expect(terminalNotificationTags(session).map(sessionOfNotificationTag)).toEqual([session, session]);
  });

  it("ターミナル以外の通知のtagからは取り出さない", () => {
    expect(sessionOfNotificationTag("sshc-notification-permission")).toBeNull();
    expect(sessionOfNotificationTag("sshc-transfer-1")).toBeNull();
    expect(sessionOfNotificationTag("sshc-terminal-")).toBeNull();
  });
});
