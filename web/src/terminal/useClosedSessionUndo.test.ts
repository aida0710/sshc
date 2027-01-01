import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SplitGroup } from "../splitView/splitGroups";
import type { ClosedSession } from "./closedSessions";
import type { TerminalSession } from "../api/terminalSessions";
import type { SessionCloseResult, SessionUndoCloseResult } from "./sessions";
import { useClosedSessionUndo } from "./useClosedSessionUndo";

const pelican: ClosedSession = { id: "pelican", title: "pelican", undoUntil: Number.MAX_SAFE_INTEGER };
const r100: ClosedSession = { id: "r100", title: "r100", undoUntil: Number.MAX_SAFE_INTEGER };
const dunlin: ClosedSession = { id: "dunlin", title: "dunlin", undoUntil: Number.MAX_SAFE_INTEGER };
// r100 の右に pelican を並べた分割。
const split: SplitGroup = {
  number: 3,
  view: { root: { direction: "horizontal", ratio: 40, first: { sessionId: "r100" }, second: { sessionId: "pelican" } }, activeSessionId: "pelican", focusMode: false, focusRevision: 1 },
};

// closed は、エンジンが閉じたものとして一覧に載せているセッションである。閉じた答えにも載る。
function setup({ closeResult, closed = [pelican] }: { closeResult?: SessionCloseResult; closed?: ClosedSession[] } = {}) {
  const terminalSessions = {
    sessions: [{ id: "r100" }, { id: "pelican" }] as TerminalSession[],
    close: vi.fn(async () => closeResult ?? { kind: "undoable" as const, closed: pelican }),
    closeAll: vi.fn(async () => [r100, pelican]),
    undoClose: vi.fn(async (): Promise<SessionUndoCloseResult> => "restored"),
    closed,
  };
  const splitView = { groups: [split], dispatch: vi.fn() };
  const revealTerminal = vi.fn();
  // 型を付けないと、rerender の受け取る型が listed だけに決まり、runTarget を渡せない。
  const initialProps: { listed: ClosedSession[]; runTarget?: string | null } = { listed: closed };
  const hook = renderHook(({ listed, runTarget = null }: typeof initialProps) => useClosedSessionUndo({
    terminalSessions: { ...terminalSessions, closed: listed }, splitView, runTarget, revealTerminal,
  }), { initialProps });
  return { ...hook, terminalSessions, splitView, revealTerminal };
}

// pendingUndo は、答えをテストが決めるまで返さない取り消しである。
function pendingUndo() {
  let answer!: (result: SessionUndoCloseResult) => void;
  const asked = new Promise<SessionUndoCloseResult>((resolve) => { answer = resolve; });
  return { asked, answer };
}

describe("closing a session from the screen and undoing it", () => {
  it("offers the undo for a closed session, asked about or not, once the engine keeps it", async () => {
    const { result, terminalSessions } = setup();
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]));
    expect(terminalSessions.close).toHaveBeenCalledWith("pelican");
  });

  it("keeps the offer for the first session when a second one is closed", async () => {
    const { result, terminalSessions } = setup({ closed: [dunlin, pelican] });
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]));
    terminalSessions.close.mockResolvedValueOnce({ kind: "undoable", closed: dunlin });
    act(() => result.current.closing.closeSession("dunlin"));
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }, { id: "dunlin", sessions: [dunlin] }]));
  });

  it("閉じる答えを待つあいだに別のエンジンへ替えると、替えた先には取り消しの知らせを出さない", async () => {
    const closed = [pelican];
    const { result, rerender, terminalSessions } = setup({ closed });
    let answer: (closing: { kind: "undoable"; closed: ClosedSession }) => void = () => {};
    terminalSessions.close.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    act(() => result.current.closing.closeSession("pelican"));
    rerender({ listed: closed, runTarget: "mirage" });

    await act(async () => answer({ kind: "undoable", closed: pelican }));
    expect(result.current.notices).toEqual([]);
  });

  it("戻す答えを待つあいだに別のエンジンへ替えると、分割の位置だけを戻し、ターミナルの画面へは移らない", async () => {
    const closed = [pelican];
    const { result, rerender, terminalSessions, splitView, revealTerminal } = setup({ closed });
    const undo = pendingUndo();
    terminalSessions.undoClose.mockReturnValueOnce(undo.asked);
    act(() => { void result.current.undoClose("pelican"); });
    rerender({ listed: closed, runTarget: "mirage" });

    await act(async () => {
      undo.answer("restored");
      await undo.asked;
    });
    expect(splitView.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "restore", sessionIds: ["pelican"] }));
    expect(revealTerminal).not.toHaveBeenCalled();
  });

  it("sends one close for a session whose close is pressed twice", async () => {
    const { result, terminalSessions } = setup();
    act(() => {
      result.current.closing.closeSession("pelican");
      result.current.closing.closeSession("pelican");
    });
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]));
    expect(terminalSessions.close).toHaveBeenCalledTimes(1);
  });

  it("offers nothing when the engine stopped the session at once", async () => {
    const { result, terminalSessions } = setup({ closeResult: { kind: "closed" }, closed: [] });
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(terminalSessions.close).toHaveBeenCalled());
    expect(result.current.notices).toEqual([]);
  });

  it("brings the session back into the split it was closed from and shows the terminal", async () => {
    const { result, splitView, terminalSessions, revealTerminal } = setup();
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]));

    // 戻す動きは描画を待つので、act の中で待ち切らない。
    act(() => { void result.current.undoClose("pelican"); });

    await waitFor(() => expect(revealTerminal).toHaveBeenCalled());
    expect(terminalSessions.undoClose).toHaveBeenCalledWith("pelican");
    expect(splitView.dispatch).toHaveBeenCalledWith({ type: "restore", sessionIds: ["pelican"], placement: { groupNumber: 3, view: split.view } });
    expect(result.current.notices).toEqual([]);
  });

  it("brings back the newest closed session when no session is named, as the shortcut does", async () => {
    const { result, terminalSessions } = setup({ closed: [pelican, dunlin] });
    expect(result.current.canUndo).toBe(true);

    act(() => { void result.current.undoClose(); });

    await waitFor(() => expect(terminalSessions.undoClose).toHaveBeenCalledWith("pelican"));
  });

  it("続けて2回戻すと、答えを待っているものの次に新しいセッションを頼む", async () => {
    const { result, terminalSessions } = setup({ closed: [pelican, dunlin] });
    act(() => {
      void result.current.undoClose();
      void result.current.undoClose();
    });
    await waitFor(() => expect(terminalSessions.undoClose.mock.calls).toEqual([["pelican"], ["dunlin"]]));
  });

  it("取り消しを断られても知らせが残り、もう一度押すと戻せる", async () => {
    const { result, terminalSessions, revealTerminal } = setup();
    terminalSessions.undoClose.mockResolvedValueOnce("failed");
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    await act(() => result.current.undoNotice("pelican"));
    expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]);
    expect(revealTerminal).not.toHaveBeenCalled();

    act(() => { void result.current.undoNotice("pelican"); });
    await waitFor(() => expect(revealTerminal).toHaveBeenCalled());
    expect(terminalSessions.undoClose).toHaveBeenCalledTimes(2);
    expect(result.current.notices).toEqual([]);
  });

  it("先に閉じたセッションの取り消しを断られても、知らせは閉じた順のまま残る", async () => {
    const { result, terminalSessions } = setup({ closed: [pelican, dunlin] });
    terminalSessions.close.mockResolvedValueOnce({ kind: "undoable", closed: dunlin });
    act(() => result.current.closing.closeSession("dunlin"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(2));
    terminalSessions.undoClose.mockResolvedValue("failed");

    await act(() => result.current.undoNotice("dunlin"));

    expect(result.current.notices).toEqual([{ id: "dunlin", sessions: [dunlin] }, { id: "pelican", sessions: [pelican] }]);
  });

  it("もう戻せないと断られたセッションの知らせは、出し直さない", async () => {
    const { result, terminalSessions } = setup();
    terminalSessions.undoClose.mockResolvedValueOnce("expired");
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    await act(() => result.current.undoNotice("pelican"));

    expect(result.current.notices).toEqual([]);
  });

  it("断られたときに取り消せる時間が過ぎていれば、知らせを出し直さない", async () => {
    const overdue: ClosedSession = { ...pelican, undoUntil: 0 };
    const { result, terminalSessions } = setup({ closeResult: { kind: "undoable", closed: overdue }, closed: [overdue] });
    terminalSessions.undoClose.mockResolvedValueOnce("failed");
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    await act(() => result.current.undoNotice("pelican"));

    expect(result.current.notices).toEqual([]);
  });

  it("答えを待つあいだは知らせを出さず、続けて押しても同じセッションを重ねて頼まない", async () => {
    const { result, terminalSessions } = setup();
    const undo = pendingUndo();
    terminalSessions.undoClose.mockReturnValueOnce(undo.asked);
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => {
      void result.current.undoNotice("pelican");
      void result.current.undoNotice("pelican");
    });
    expect(result.current.notices).toEqual([]);
    expect(terminalSessions.undoClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      undo.answer("failed");
      await undo.asked;
    });
    expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]);
  });

  it("答えを待つあいだにリモートセッションを切り替えると、断られても前の知らせを出し直さない", async () => {
    const { result, rerender, terminalSessions } = setup();
    const undo = pendingUndo();
    terminalSessions.undoClose.mockReturnValueOnce(undo.asked);
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toHaveLength(1));

    act(() => { void result.current.undoNotice("pelican"); });
    rerender({ listed: [], runTarget: "mirage" });
    await act(async () => {
      undo.answer("failed");
      await undo.asked;
    });

    expect(result.current.notices).toEqual([]);
  });

  it("takes the offer away once the engine no longer lists the session as closed", async () => {
    const { result, rerender } = setup();
    act(() => result.current.closing.closeSession("pelican"));
    await waitFor(() => expect(result.current.notices).toEqual([{ id: "pelican", sessions: [pelican] }]));
    rerender({ listed: [] });
    expect(result.current.notices).toEqual([]);
  });

  it("closes every session with one notice that brings them all back", async () => {
    const { result, terminalSessions, splitView } = setup({ closed: [r100, pelican] });
    await act(() => result.current.closing.closeAll());
    expect(result.current.notices).toEqual([{ id: "all-1", sessions: [r100, pelican] }]);

    act(() => { void result.current.undoNotice("all-1"); });

    await waitFor(() => expect(splitView.dispatch).toHaveBeenCalled());
    expect(terminalSessions.undoClose.mock.calls).toEqual([["r100"], ["pelican"]]);
    // 同じ分割から閉じたものは、1回でまとめて戻す。1つずつ戻すと、先に戻すほうが、まだ戻っていないペインごと分割を作り直す。
    expect(splitView.dispatch.mock.calls).toEqual([[{ type: "restore", sessionIds: ["r100", "pelican"], placement: { groupNumber: 3, view: split.view } }]]);
    expect(result.current.notices).toEqual([]);
  });

  it("すべて閉じた知らせの取り消しが途中で断られると、戻せなかったセッションだけが知らせに残る", async () => {
    const { result, terminalSessions, splitView } = setup({ closed: [r100, pelican] });
    await act(() => result.current.closing.closeAll());
    terminalSessions.undoClose.mockResolvedValueOnce("restored").mockResolvedValueOnce("failed");

    act(() => { void result.current.undoNotice("all-1"); });

    await waitFor(() => expect(splitView.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "restore", sessionIds: ["r100"] })));
    expect(result.current.notices).toEqual([{ id: "all-1", sessions: [pelican] }]);
  });

  it("offers nothing after closing every session when the engine stopped them at once", async () => {
    const { result, terminalSessions } = setup({ closed: [] });
    terminalSessions.closeAll.mockResolvedValueOnce([]);
    await act(() => result.current.closing.closeAll());
    expect(result.current.notices).toEqual([]);
  });

  it("keeps in the notice of closing every session only the ones the engine still keeps", async () => {
    const { result, rerender } = setup({ closed: [r100, pelican] });
    await act(() => result.current.closing.closeAll());
    rerender({ listed: [pelican] });
    expect(result.current.notices).toEqual([{ id: "all-1", sessions: [pelican] }]);
  });
});
