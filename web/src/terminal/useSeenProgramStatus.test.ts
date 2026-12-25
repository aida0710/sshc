import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { seenOn, useSeenProgramStatus } from "./useSeenProgramStatus";

function done(id: string, version: number): TerminalSession {
  return {
    id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-10-29T09:00:00Z", state: "connected", problem: "",
    programStatus: { state: "done", version, changedAt: "2026-10-29T09:05:00Z" },
  };
}

describe("useSeenProgramStatus", () => {
  afterEach(() => vi.restoreAllMocks());

  it("counts a result as seen on the session on screen, and only there", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { result, rerender } = renderHook(({ sessions, active }) => seenOn(useSeenProgramStatus({ sessions, sessionsLoaded: true, activeSessionId: active, runTarget: null }), null), {
      initialProps: { sessions: [done("a", 2), done("b", 5)], active: "a" },
    });
    expect(result.current.get("a")).toBe(2);
    expect(result.current.has("b")).toBe(false);

    rerender({ sessions: [done("a", 3), done("b", 5)], active: "a" });
    expect(result.current.get("a")).toBe(3);
    rerender({ sessions: [done("a", 3), done("b", 5)], active: "b" });
    expect(result.current.get("b")).toBe(5);
  });

  it("Claude Code がシェルを残して依頼を終えたセッションでは、終えた記録を見たことにする", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const changedAt = "2026-10-29T09:05:00Z";
    const session: TerminalSession = {
      ...done("a", 9),
      programStatus: { state: "working", app: "claude-code", title: "Dev server", version: 4, changedAt },
      mainProgramStatus: { state: "done", app: "claude-code", version: 9, changedAt },
    };
    const { result } = renderHook(() => seenOn(useSeenProgramStatus({ sessions: [session], sessionsLoaded: true, activeSessionId: "a", runTarget: null }), null));
    expect(result.current.get("a")).toBe(9);
  });

  it("does not count a result that came while the person was away until they come back", () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { result } = renderHook(() => seenOn(useSeenProgramStatus({ sessions: [done("a", 2)], sessionsLoaded: true, activeSessionId: "a", runTarget: null }), null));
    expect(result.current.has("a")).toBe(false);

    focus.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(result.current.get("a")).toBe(2);
  });

  it("forgets a session once it is closed", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { result, rerender } = renderHook(({ sessions }) => seenOn(useSeenProgramStatus({ sessions, sessionsLoaded: true, activeSessionId: "a", runTarget: null }), null), {
      initialProps: { sessions: [done("a", 2)] },
    });
    rerender({ sessions: [] });
    expect(result.current.size).toBe(0);
  });

  it("リモートセッションを切り替えても、前のエンジンで見た結果を覚えている", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    type Props = { sessions: TerminalSession[]; loaded: boolean; active: string | null; runTarget: string | null };
    const initialProps: Props = { sessions: [done("a", 2)], loaded: true, active: "a", runTarget: null };
    const { result, rerender } = renderHook((props: Props) =>
      useSeenProgramStatus({ sessions: props.sessions, sessionsLoaded: props.loaded, activeSessionId: props.active, runTarget: props.runTarget }), { initialProps });

    // 切り替えた直後は、次のエンジンの一覧がまだ届いていない。
    rerender({ sessions: [], loaded: false, active: null, runTarget: "pelican" });
    rerender({ sessions: [done("b", 4)], loaded: true, active: "b", runTarget: "pelican" });

    expect(seenOn(result.current, null).get("a")).toBe(2);
    expect(seenOn(result.current, "pelican").get("b")).toBe(4);
  });
});
