import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import type { AndroidBridge } from "../android/native";
import type { TerminalSession } from "../api/terminalSessions";
import { useProgramWaitSeenReport } from "./useProgramWaitSeenReport";

const working: TerminalSession = {
  id: "one", kind: "shell", workspaceId: "default", title: "Claude Code",
  startedAt: "2026-12-08T08:00:00Z", state: "connected", problem: "",
  mainProgramStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" },
};
const waiting: TerminalSession = { ...working, mainProgramStatus: { state: "blocked", kind: "permission", version: 2, changedAt: "2026-12-08T09:01:00Z" } };

function renderWith(session: TerminalSession, active: string | null = "one", engine: string | null = null) {
  return renderHook(
    ({ listed, shown }: { listed: TerminalSession; shown: string | null }) => useProgramWaitSeenReport({ runTarget: engine, sessions: [listed], activeSessionId: shown }),
    { initialProps: { listed: session, shown: active } },
  );
}

describe("useProgramWaitSeenReport", () => {
  let bridge: AndroidBridge;

  beforeEach(() => {
    bridge = fakeAndroidBridge();
    window.sshcAndroid = bridge;
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  afterEach(() => {
    delete window.sshcAndroid;
    vi.restoreAllMocks();
  });

  it("tells the app that the session on screen waits for the person", () => {
    const { rerender } = renderWith(working);
    expect(bridge.programWaitSeen).not.toHaveBeenCalled();
    rerender({ listed: waiting, shown: "one" });
    expect(bridge.programWaitSeen).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one");
  });

  it("names the remote session the waiting session runs on", () => {
    renderWith(waiting, "one", "mirage");
    expect(bridge.programWaitSeen).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one@mirage");
  });

  // アプリがまだ知らない待ちを知らせても、アプリは覚えない。次に一覧を読んだときに、もう一度伝わる。
  it("tells the app again each time the list is read", () => {
    const { rerender } = renderWith(waiting);
    rerender({ listed: { ...waiting }, shown: "one" });
    expect(bridge.programWaitSeen).toHaveBeenCalledTimes(2);
  });

  it("does not tell the app about a session that is not on screen until it is shown", () => {
    const { rerender } = renderWith(waiting, null);
    expect(bridge.programWaitSeen).not.toHaveBeenCalled();
    rerender({ listed: waiting, shown: "one" });
    expect(bridge.programWaitSeen).toHaveBeenCalledOnce();
  });

  it("tells the app once the person comes back to a wait that began while they were away", () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    renderWith(waiting);
    expect(bridge.programWaitSeen).not.toHaveBeenCalled();
    vi.mocked(document.hasFocus).mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    expect(bridge.programWaitSeen).toHaveBeenCalledOnce();
  });
});
