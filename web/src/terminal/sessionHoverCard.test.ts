import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { translatorFor } from "../testing/translator";
import type { ActivitySession } from "./sessionActivity";
import { sessionHoverCardContent } from "./sessionHoverCard";

const t = translatorFor("en");
const changedAt = "2026-12-08T09:00:00Z";

function entry(overrides: Partial<TerminalSession>, place: Partial<Omit<ActivitySession, "session">> = {}): ActivitySession {
  return {
    session: { id: "s", kind: "ssh", alias: "mirage", workspaceId: "default", title: "mirage", startedAt: changedAt, state: "connected", problem: "", ...overrides },
    runTarget: null,
    workspaceName: "Main",
    unread: false,
    programStatus: null,
    ...place,
  };
}

describe("sessionHoverCardContent", () => {
  it("書くのは、タイトル、接続名とワークスペース、作業フォルダ、プログラムの名前と状態と文の全部", () => {
    const message = "Reading src/terminal/SessionList.tsx and every file it imports, then running the unit tests";
    const content = sessionHoverCardContent(t, entry({
      workingDirectory: "~/src/sshc",
      programStatus: { state: "working", app: "claude", title: "Refactor", message, version: 4, changedAt },
    }));

    expect(content.title).toBe("mirage");
    expect(content.place).toBe("mirage · Main");
    expect(content.workingDirectory).toBe("~/src/sshc");
    expect(content.program).toEqual({ name: "claude", state: { text: "Working", tone: "text-accent" }, title: "Refactor", message });
    expect(content.status).toBeNull();
  });

  it("休んでいるプログラムも、名前と状態を書く", () => {
    const content = sessionHoverCardContent(t, entry({ programStatus: { state: "idle", app: "claude", version: 1, changedAt } }));

    expect(content.program?.state.text).toBe("Idle");
  });

  it("ほかのリモートセッションのセッションには、その接続名も書き、ローカルシェルでは同じ名前を2度書かない", () => {
    expect(sessionHoverCardContent(t, entry({}, { runTarget: "pelican" })).place).toBe("mirage · Main · pelican");
    expect(sessionHoverCardContent(t, entry({ kind: "shell", title: "zsh" }, { runTarget: "pelican" })).place).toBe("pelican · Main");
  });

  it("進み具合は OSC 9;4 を先に使い、無ければ OSC 7501 の数を使い、どちらも無ければ棒を出さない", () => {
    expect(sessionHoverCardContent(t, entry({
      programProgress: { state: "paused", percent: 30 },
      programStatus: { state: "working", progress: 80, version: 1, changedAt },
    })).progress).toEqual({ label: "Program progress (paused)", percent: 30, tone: "text-notice-ink" });
    expect(sessionHoverCardContent(t, entry({ programProgress: { state: "indeterminate" } })).progress?.percent).toBeNull();
    expect(sessionHoverCardContent(t, entry({ programStatus: { state: "working", progress: 80, version: 1, changedAt } })).progress?.percent).toBe(80);
    expect(sessionHoverCardContent(t, entry({ programStatus: { state: "working", version: 1, changedAt } })).progress).toBeNull();
  });

  it("つながっていないセッションは、プログラムの代わりに状態の文を書く", () => {
    const content = sessionHoverCardContent(t, entry({
      state: "exited",
      exited: { code: 1, signal: "", at: changedAt },
      programStatus: { state: "working", app: "claude", version: 1, changedAt },
      programProgress: { state: "normal", percent: 50 },
    }));

    expect(content.program).toBeNull();
    expect(content.progress).toBeNull();
    expect(content.status?.tone).toBe("text-danger");
  });

  it("まだ見ていない通知があるときだけ、通知の文を書く", () => {
    const lastNotification = { title: "Build", body: "Finished on dunlin", occurredAt: changedAt };
    expect(sessionHoverCardContent(t, entry({ lastNotification }, { unread: true })).notification).toContain("Finished on dunlin");
    expect(sessionHoverCardContent(t, entry({ lastNotification })).notification).toBeNull();
  });
});
