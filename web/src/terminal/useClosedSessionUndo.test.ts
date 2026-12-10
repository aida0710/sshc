import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SplitGroup } from "../splitView/splitGroups";
import type { ClosedSession } from "./closedSessions";
import type { SessionCloseResult } from "./sessions";
import { useClosedSessionUndo } from "./useClosedSessionUndo";

const pelican: ClosedSession = { id: "pelican", title: "pelican", undoUntil: Number.MAX_SAFE_INTEGER };
// r100 の右に pelican を並べた分割。
const split: SplitGroup = {
  number: 3,
  view: { root: { direction: "horizontal", ratio: 40, first: { sessionId: "r100" }, second: { sessionId: "pelican" } }, activeSessionId: "pelican", focusMode: false, focusRevision: 1 },
};

// closed は、エンジンが閉じたものとして一覧に載せているセッションである。閉じた答えにも載る。
function setup({ closeResult, closed = [pelican] }: { closeResult?: SessionCloseResult; closed?: ClosedSession[] } = {}) {
  const terminalSessions = {
    close: vi.fn(async () => closeResult ?? { kind: "undoable" as const, closed: pelican }),
    undoClose: vi.fn(async () => true),
    closed,
  };
  const splitView = { groups: [split], dispatch: vi.fn() };
  const revealTerminal = vi.fn();
  const hook = renderHook(({ listed }: { listed: ClosedSession[] }) => useClosedSessionUndo({
    terminalSessions: { ...terminalSessions, closed: listed }, splitView, runTarget: null, revealTerminal,
  }), { initialProps: { listed: closed } });
  return { ...hook, terminalSessions, splitView, revealTerminal };
}

describe("closing a session from the screen and undoing it", () => {
  it("offers the undo for a session closed without asking, once the engine keeps it", async () => {
    const { result, terminalSessions } = setup();
    act(() => result.current.closing.closeSession("pelican", { offersUndo: true }));
    await waitFor(() => expect(result.current.toasts).toEqual([pelican]));
    expect(terminalSessions.close).toHaveBeenCalledWith("pelican");
  });

  it("offers nothing for a session closed after the person confirmed", async () => {
    const { result, terminalSessions } = setup();
    act(() => result.current.closing.closeSession("pelican", { offersUndo: false }));
    await waitFor(() => expect(terminalSessions.close).toHaveBeenCalledWith("pelican"));
    expect(result.current.toasts).toEqual([]);
    // 知らせは出さないが、ショートカットとコマンド検索からは戻せる。
    expect(result.current.canUndo).toBe(true);
  });

  it("keeps the offer for the first session when a second one is closed", async () => {
    const dunlin: ClosedSession = { id: "dunlin", title: "dunlin", undoUntil: Number.MAX_SAFE_INTEGER };
    const { result, terminalSessions } = setup({ closed: [dunlin, pelican] });
    act(() => result.current.closing.closeSession("pelican", { offersUndo: true }));
    await waitFor(() => expect(result.current.toasts).toEqual([pelican]));
    terminalSessions.close.mockResolvedValueOnce({ kind: "undoable", closed: dunlin });
    act(() => result.current.closing.closeSession("dunlin", { offersUndo: true }));
    await waitFor(() => expect(result.current.toasts).toEqual([pelican, dunlin]));
  });

  it("sends one close for a session whose close is pressed twice", async () => {
    const { result, terminalSessions } = setup();
    act(() => {
      result.current.closing.closeSession("pelican", { offersUndo: true });
      result.current.closing.closeSession("pelican", { offersUndo: true });
    });
    await waitFor(() => expect(result.current.toasts).toEqual([pelican]));
    expect(terminalSessions.close).toHaveBeenCalledTimes(1);
  });

  it("offers nothing when the engine stopped the session at once", async () => {
    const { result, terminalSessions } = setup({ closeResult: { kind: "closed" }, closed: [] });
    act(() => result.current.closing.closeSession("pelican", { offersUndo: true }));
    await waitFor(() => expect(terminalSessions.close).toHaveBeenCalled());
    expect(result.current.toasts).toEqual([]);
  });

  it("brings the session back into the split it was closed from and shows the terminal", async () => {
    const { result, splitView, terminalSessions, revealTerminal } = setup();
    act(() => result.current.closing.closeSession("pelican", { offersUndo: true }));
    await waitFor(() => expect(result.current.toasts).toEqual([pelican]));

    // 戻す動きは描画を待つので、act の中で待ち切らない。
    act(() => { void result.current.undoClose("pelican"); });

    await waitFor(() => expect(revealTerminal).toHaveBeenCalled());
    expect(terminalSessions.undoClose).toHaveBeenCalledWith("pelican");
    expect(splitView.dispatch).toHaveBeenCalledWith({ type: "restore", sessionId: "pelican", placement: { groupNumber: 3, view: split.view } });
    expect(result.current.toasts).toEqual([]);
  });

  it("brings back the newest closed session when no session is named, as the shortcut does", async () => {
    const older: ClosedSession = { id: "dunlin", title: "dunlin", undoUntil: Number.MAX_SAFE_INTEGER };
    const { result, terminalSessions } = setup({ closed: [pelican, older] });
    expect(result.current.canUndo).toBe(true);

    act(() => { void result.current.undoClose(); });

    await waitFor(() => expect(terminalSessions.undoClose).toHaveBeenCalledWith("pelican"));
  });

  it("takes the offer away once the engine no longer lists the session as closed", async () => {
    const { result, rerender } = setup();
    act(() => result.current.closing.closeSession("pelican", { offersUndo: true }));
    await waitFor(() => expect(result.current.toasts).toEqual([pelican]));
    rerender({ listed: [] });
    expect(result.current.toasts).toEqual([]);
  });
});
