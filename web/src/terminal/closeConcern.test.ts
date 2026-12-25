import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { closeConcernOf } from "./closeConcern";

const session = (extra: Partial<TerminalSession> = {}): TerminalSession => ({
  id: "r100", kind: "ssh", alias: "r100", workspaceId: "default", title: "r100", startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "", ...extra,
});
const nothingSeen = { unreadBySession: new Set<string>(), seenProgramStatus: new Map<string, number>() };

describe("what to ask about before closing a session", () => {
  it("asks nothing for a shell where nothing runs", () => {
    expect(closeConcernOf(session(), nothingSeen)).toBeNull();
  });

  it.each(["working", "blocked"] as const)("names the program that is %s", (state) => {
    const concern = closeConcernOf(session({ programStatus: { state, app: "Claude Code", version: 3, changedAt: "2026-12-08T09:00:00Z" } }), nothingSeen);
    expect(concern).toEqual({ program: expect.objectContaining({ state, app: "Claude Code" }), unread: false });
  });

  it("Claude Code が返事を終えていても、残したシェルが動いているあいだは、作業中として知らせる", () => {
    const main = { state: "working" as const, app: "claude-code", message: "1 shell still running", version: 3, changedAt: "2026-12-08T09:00:00Z" };
    const seen = { ...nothingSeen, seenProgramStatus: new Map([["r100", 3]]) };
    expect(closeConcernOf(session({ programStatus: main, mainProgramStatus: main }), seen)?.program).toMatchObject({ state: "working", message: "1 shell still running" });

    const child = { state: "working" as const, app: "claude-code", title: "Dev server", version: 2, changedAt: "2026-12-08T09:00:00Z" };
    expect(closeConcernOf(session({ programStatus: child, mainProgramStatus: { ...main, state: "idle" } }), seen)?.program?.state).toBe("working");
  });

  it("asks about a program that just finished until its result has been on screen", () => {
    const finished = session({ programStatus: { state: "done", app: "Claude Code", version: 4, changedAt: "2026-12-08T09:00:00Z" } });
    expect(closeConcernOf(finished, nothingSeen)?.program?.state).toBe("done");
    expect(closeConcernOf(finished, { ...nothingSeen, seenProgramStatus: new Map([["r100", 4]]) })).toBeNull();
  });

  it("asks about an unread notification", () => {
    expect(closeConcernOf(session(), { ...nothingSeen, unreadBySession: new Set(["r100"]) })).toEqual({ program: null, unread: true });
  });

  it("asks nothing for a session that has ended", () => {
    const ended = session({ state: "exited", exited: { code: 0, signal: "", at: "2026-12-08T09:10:00Z" }, programStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" } });
    expect(closeConcernOf(ended, { ...nothingSeen, unreadBySession: new Set(["r100"]) })).toBeNull();
  });
});
