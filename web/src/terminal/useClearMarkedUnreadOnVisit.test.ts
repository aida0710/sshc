import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { useClearMarkedUnreadOnVisit } from "./useClearMarkedUnreadOnVisit";

const session = (id: string, markedUnread: boolean): TerminalSession => ({
  id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T01:00:00Z", state: "connected", problem: "",
  ...(markedUnread ? { markedUnread: true } : {}),
});

// jsdom never gives the document focus; a person looking at sshc does.
beforeEach(() => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderClearing(initial: { sessions: TerminalSession[]; active: string | null }) {
  const onMarkRead = vi.fn();
  const rendered = renderHook(
    ({ sessions, active }: { sessions: TerminalSession[]; active: string | null }) =>
      useClearMarkedUnreadOnVisit(sessions, { activeSessionId: active, onMarkRead }),
    { initialProps: initial },
  );
  return { ...rendered, onMarkRead };
}

describe("useClearMarkedUnreadOnVisit", () => {
  it("keeps a mark put on the session in view until the person comes back to it", () => {
    const { rerender, onMarkRead } = renderClearing({ sessions: [session("r100", false), session("mirage", false)], active: "r100" });

    rerender({ sessions: [session("r100", true), session("mirage", false)], active: "r100" });
    expect(onMarkRead).not.toHaveBeenCalled();

    rerender({ sessions: [session("r100", true), session("mirage", false)], active: "mirage" });
    rerender({ sessions: [session("r100", true), session("mirage", false)], active: "r100" });
    expect(onMarkRead).toHaveBeenCalledExactlyOnceWith("r100");
  });

  it("clears the mark when the person returns to sshc with the session in view", () => {
    const { rerender, onMarkRead } = renderClearing({ sessions: [session("dunlin", false)], active: "dunlin" });
    rerender({ sessions: [session("dunlin", true)], active: "dunlin" });
    expect(onMarkRead).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("focus"));

    expect(onMarkRead).toHaveBeenCalledExactlyOnceWith("dunlin");
  });

  it("leaves the mark while the person is away", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { onMarkRead } = renderClearing({ sessions: [session("r100", true)], active: "r100" });

    expect(onMarkRead).not.toHaveBeenCalled();
  });
});
