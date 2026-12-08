import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { useShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

function session(id: string): TerminalSession {
  return { id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "" };
}

type Props = { runTarget: string | null; sessions: TerminalSession[]; sessionsLoaded: boolean };

function renderShow(initialProps: Props, selectRunTarget: (runTarget: string | null) => boolean = () => true) {
  const showSession = vi.fn();
  const select = vi.fn(selectRunTarget);
  const hook = renderHook((props: Props) => useShowSessionOnRunTarget({ ...props, showSession, selectRunTarget: select }), { initialProps });
  return { ...hook, showSession, select };
}

describe("useShowSessionOnRunTarget", () => {
  it("選んでいるエンジンのセッションは、すぐ開く", () => {
    const { result, showSession, select } = renderShow({ runTarget: null, sessions: [session("r100")], sessionsLoaded: true });

    act(() => result.current({ runTarget: null, sessionId: "r100" }));

    expect(showSession).toHaveBeenCalledWith("r100");
    expect(select).not.toHaveBeenCalled();
  });

  it("ほかのエンジンのセッションは、そのエンジンを選び、一覧を読み終えてから開く", () => {
    const { result, rerender, showSession, select } = renderShow({ runTarget: null, sessions: [session("r100")], sessionsLoaded: true });

    act(() => result.current({ runTarget: "pelican", sessionId: "mirage" }));
    expect(select).toHaveBeenCalledWith("pelican");

    rerender({ runTarget: "pelican", sessions: [], sessionsLoaded: false });
    expect(showSession).not.toHaveBeenCalled();

    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });
    expect(showSession).toHaveBeenCalledWith("mirage");
  });

  it("読み終えた一覧にもう無いセッションは開かない", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true });

    act(() => result.current({ runTarget: "pelican", sessionId: "mirage" }));
    rerender({ runTarget: "pelican", sessions: [session("dunlin")], sessionsLoaded: true });

    expect(showSession).not.toHaveBeenCalled();
  });

  it("エンジンを替えなかったときは、あとで同じエンジンを選んでも開かない", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true }, () => false);

    act(() => result.current({ runTarget: "pelican", sessionId: "mirage" }));
    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });

    expect(showSession).not.toHaveBeenCalled();
  });
});
