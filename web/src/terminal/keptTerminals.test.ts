import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { SplitViewController } from "../splitView/useSplitView";
import { keptTerminalUsable } from "./keptTerminals";

const session: TerminalSession = {
  id: "s1", kind: "shell", workspaceId: "default", title: "r100", startedAt: "2026-12-24T00:00:00Z", state: "connected", problem: "", forwards: [],
};

function left(sessions: TerminalSession[], activeSessionId: string | null) {
  return { sessions, splitView: { state: { activeSessionId } } as SplitViewController };
}

const waiting = { kept: left([session], "s1"), jumpingTo: null };

describe("keptTerminalUsable", () => {
  it("前に開いていたターミナルがあれば、一覧を待つあいだも使える", () => {
    expect(keptTerminalUsable(waiting)).toBe(true);
  });

  it("初めて選んだ実行先と、セッションが1つも無かった実行先では、使えるターミナルが無い", () => {
    expect(keptTerminalUsable({ ...waiting, kept: undefined })).toBe(false);
    expect(keptTerminalUsable({ ...waiting, kept: left([], null) })).toBe(false);
  });

  it("ほかのセッションを選んで開いている途中は使えず、前に開いていたものを選んだときは使える", () => {
    expect(keptTerminalUsable({ ...waiting, jumpingTo: "s2" })).toBe(false);
    expect(keptTerminalUsable({ ...waiting, jumpingTo: "s1" })).toBe(true);
  });
});
