import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { en } from "../i18n/messages";
import { ToastContext } from "../ui/toastContext";
import type { RunTargetActivitySource } from "./sessionActivity";
import { useShowNextWaitingSession } from "./useShowNextWaitingSession";

function sourceWith(state: "blocked" | "working"): RunTargetActivitySource {
  const session: TerminalSession = {
    id: "one", kind: "shell", workspaceId: "default", title: "sh", startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
    programStatus: { state, version: 1, changedAt: "2026-12-08T09:01:00Z" },
  };
  return { runTarget: "pelican", sessions: [session], workspaces: [{ id: "default", name: "", hidden: false, builtIn: true }], unread: new Set(), seenProgramStatus: new Map() };
}

describe("useShowNextWaitingSession", () => {
  function press(state: "blocked" | "working") {
    const show = vi.fn(() => true);
    const toast = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(ToastContext.Provider, { value: toast }, children);
    const { result } = renderHook(() => useShowNextWaitingSession({ sources: [sourceWith(state)], current: null, show }), { wrapper });
    result.current();
    return { show, toast };
  }

  it("opens the waiting session, on the engine it runs on", () => {
    const { show, toast } = press("blocked");
    expect(show).toHaveBeenCalledExactlyOnceWith({ runTarget: "pelican", sessionId: "one" });
    expect(toast).not.toHaveBeenCalled();
  });

  it("says briefly that nothing is waiting, and moves nowhere", () => {
    const { show, toast } = press("working");
    expect(show).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith(en["sessionActivity.noneWaiting"], expect.anything());
  });
});
