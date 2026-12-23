import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { ToastContext } from "../ui/toastContext";
import { useOpenNotifiedSession } from "./useOpenNotifiedSession";
import type { SessionShowOutcome, ShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

const one: TerminalSession = {
  id: "one", kind: "shell", workspaceId: "default", title: "sh",
  startedAt: "2026-12-08T08:00:00Z", state: "connected", problem: "",
};

describe("useOpenNotifiedSession", () => {
  // mirage を選んでいる。一覧にはセッション one だけがある。
  function renderOpener(outcome: SessionShowOutcome = "shown") {
    const show = vi.fn<ShowSessionOnRunTarget>((_, onOutcome) => { onOutcome?.(outcome); return true; });
    const toast = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(ToastContext.Provider, { value: toast }, children);
    const { result } = renderHook(
      () => useOpenNotifiedSession({ runTarget: "mirage", sessions: [one], sessionsLoaded: true, engines: ["mirage", "r100"], show }),
      { wrapper },
    );
    return { open: result.current, show, toast };
  }

  it("shows the session on the engine it runs on", () => {
    const { open, show, toast } = renderOpener();

    open({ runTarget: "mirage", sessionId: "one" });
    open({ runTarget: "r100", sessionId: "two" });
    open({ runTarget: null, sessionId: "three" });

    expect(show.mock.calls.map(([notified]) => notified)).toEqual([
      { runTarget: "mirage", sessionId: "one" }, { runTarget: "r100", sessionId: "two" }, { runTarget: null, sessionId: "three" },
    ]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("says that the session is closed when its engine no longer lists it", () => {
    const { open, show, toast } = renderOpener("gone");

    open({ runTarget: "mirage", sessionId: "closed" });
    expect(show).not.toHaveBeenCalled();
    open({ runTarget: "r100", sessionId: "closed" });

    expect(toast).toHaveBeenCalledTimes(2);
  });

  it("does not choose a remote session that was taken off the list", () => {
    const { open, show, toast } = renderOpener();

    open({ runTarget: "pelican", sessionId: "one" });

    expect(show).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnce();
  });
});
