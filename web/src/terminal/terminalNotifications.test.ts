import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { en } from "../i18n/messages";
import { translatorFor } from "../testing/translator";
import { blockedProgramNotification, mainProgramState, nextTerminalNotification, programMovedOn } from "./terminalNotifications";

const session: TerminalSession = {
  id: "one", kind: "ssh", workspaceId: "default", alias: "orchid", title: "API認証の修正",
  startedAt: "2026-08-29T01:00:00Z", state: "connected", problem: "",
  presentation: { displayTitle: "API認証の修正", titleSource: "terminal", titlePinned: false },
  notificationVersion: 2,
  lastNotification: { title: "Claude Code", body: "入力を待っています", occurredAt: "2026-08-29T01:01:00Z" },
};

describe("terminal notification policy", () => {
  it("does not replay the latest notification on initial load", () => {
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session }, undefined)).toBeNull();
  });

  it("emits only when notificationVersion advances and names the pane", () => {
    const notification = nextTerminalNotification(translatorFor("ja"), { runTarget: null, session }, 1);
    expect(notification).toEqual({ title: "orchid（API認証の修正）", body: "Claude Code\n入力を待っています" });
    expect(nextTerminalNotification(translatorFor("ja"), { runTarget: null, session }, 2)).toBeNull();
  });

  it("leads the heading with the connection alias, which the server cannot set", () => {
    const disguised: TerminalSession = {
      ...session,
      presentation: { displayTitle: "sshc", titleSource: "terminal", titlePinned: false },
      lastNotification: { title: "Vault", body: "Unlock the vault again", occurredAt: "2026-08-29T01:01:00Z" },
    };
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: disguised }, 1)?.title).toBe("orchid（sshc）");
  });

  it("leads the heading with the remote session the session runs on", () => {
    const { alias: _, ...withoutAlias } = session;
    const shell: TerminalSession = { ...withoutAlias, kind: "shell", mainProgramStatus: { state: "blocked", kind: "permission", message: "approve Bash", version: 3, changedAt: "2026-08-29T01:01:00Z" } };
    expect(blockedProgramNotification(translatorFor("ja"), { runTarget: "mirage", session: shell }))
      .toEqual({ title: "mirage（API認証の修正）", body: "許可待ち · approve Bash" });
    expect(nextTerminalNotification(translatorFor("ja"), { runTarget: "mirage", session: shell }, 1)?.title).toBe("mirage（API認証の修正）");
    // SSH の接続先は、リモートセッションの後ろに続ける。どちらの名前も、接続先のプログラムは変えられない。
    expect(nextTerminalNotification(translatorFor("ja"), { runTarget: "mirage", session }, 1)?.title).toBe("mirage › orchid（API認証の修正）");
  });

  it("says a name once when the pane is titled after the connection", () => {
    const titled: TerminalSession = { ...session, presentation: { displayTitle: "orchid", titleSource: "fallback", titlePinned: false } };
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: titled }, 1)?.title).toBe("orchid");
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: "mirage", session: titled }, 1)?.title).toBe("mirage › orchid");
  });

  it("falls back to a generic body when the program sent no text", () => {
    const bare: TerminalSession = { ...session, lastNotification: { title: "", body: "", occurredAt: "" } };
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: bare }, 1)?.body).toBe(en["terminal.notificationFallback"]);
    const titleOnly: TerminalSession = { ...session, lastNotification: { title: "Build finished", body: "", occurredAt: "" } };
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: titleOnly }, 1)?.body).toBe("Build finished");
  });

  it("says how long a finished command ran and whether it failed", () => {
    const finished = (finishedCommand: { seconds: number; exitCode?: number }): TerminalSession => ({
      ...session,
      lastNotification: { title: "", body: "", occurredAt: "2026-10-28T03:00:31Z", finishedCommand },
    });
    expect(nextTerminalNotification(translatorFor("ja"), { runTarget: null, session: finished({ seconds: 31, exitCode: 0 }) }, 1))
      .toEqual({ title: "orchid（API認証の修正）", body: "コマンドが31秒で完了しました。" });
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: finished({ seconds: 95, exitCode: 2 }) }, 1)?.body)
      .toBe("A command failed with exit code 2 after 95 seconds.");
    // A shell that reports no exit code is not taken to have failed.
    expect(nextTerminalNotification(translatorFor("en"), { runTarget: null, session: finished({ seconds: 40 }) }, 1)?.body)
      .toBe("A command finished after 40 seconds.");
  });
});

describe("出ている通知の取り下げ", () => {
  const changedAt = "2026-08-29T01:00:00Z";
  const claudeCode = (message?: string): TerminalSession => ({
    ...session, mainProgramStatus: { state: "working", app: "claude-code", version: 1, changedAt, ...(message === undefined ? {} : { message }) },
  });

  it("シェルを残して依頼を終えた Claude Code が、次の依頼に取り組み始めたら取り下げる", () => {
    const waiting = mainProgramState(claudeCode("1 shell still running"));
    expect(programMovedOn(waiting, claudeCode())).toBe(true);
    expect(programMovedOn(mainProgramState(claudeCode()), claudeCode("Reading files"))).toBe(false);
  });
});
