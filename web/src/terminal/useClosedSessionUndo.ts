import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SplitPlacement } from "../splitView/splitPlacement";
import { splitPlacementOf } from "../splitView/splitGroups";
import type { SplitViewController } from "../splitView/useSplitView";
import { latestUndoable, type ClosedSession } from "./closedSessions";
import type { SessionClosing } from "./sessionClosingContext";
import { sessionMotionsSettled, type SessionMotion } from "./sessionMotion";
import type { TerminalSessionsState } from "./sessions";

const noMotions: ReadonlyMap<string, SessionMotion> = new Map();
const noToasts: readonly ClosedSession[] = [];

// useClosedSessionUndo は、画面でセッションを閉じる操作と、それを取り消す操作をまとめる。
// 閉じるときは動かさずにすぐ閉じ、確かめずに閉じたものが取り消せるなら知らせ（toast）を出す。続けて閉じた
// ものの知らせは並べて出し、前の知らせを置き換えない。分割表示のどこにいたかを覚えておき、取り消すと同じ
// 位置に戻して、戻ったことを動きで見せる。
export function useClosedSessionUndo({ terminalSessions, splitView, runTarget, revealTerminal }: {
  terminalSessions: Pick<TerminalSessionsState, "close" | "undoClose" | "closed">;
  splitView: Pick<SplitViewController, "groups" | "dispatch">;
  runTarget: string | null;
  // revealTerminal は、戻したセッションを見せるために、ターミナルの画面を出す。
  revealTerminal: () => void;
}) {
  const { close, undoClose: undoCloseOnEngine, closed } = terminalSessions;
  const [motions, setMotions] = useState(noMotions);
  // 新しく閉じたものを後ろに足す。知らせは閉じた順に並ぶ。
  const [toasts, setToasts] = useState(noToasts);
  // 閉じる要求を送って答えを待っているセッション。× を続けて押しても、要求を重ねない。
  const closingIds = useRef(new Set<string>());
  // 閉じる直前の分割の位置。戻すときに使う。ID はエンジンをまたいでも重ならない。
  const placements = useRef(new Map<string, SplitPlacement | null>());
  const groups = useRef(splitView.groups);
  groups.current = splitView.groups;

  // 知らせと動きは、選んでいるリモートセッションのものだけを出す。
  const [shownRunTarget, setShownRunTarget] = useState(runTarget);
  if (shownRunTarget !== runTarget) {
    setShownRunTarget(runTarget);
    setToasts(noToasts);
    setMotions(noMotions);
  }

  // 戻る動きの印を描いてから、その動きを待つ。印が描かれたことは、描画のあとの layout effect が知らせる。
  const committed = useRef<(() => void)[]>([]);
  useLayoutEffect(() => {
    const waiting = committed.current;
    committed.current = [];
    for (const resolve of waiting) resolve();
  }, [motions]);
  const markCommitted = useCallback(() => new Promise<void>((resolve) => committed.current.push(resolve)), []);

  const setMotion = useCallback((id: string, motion: SessionMotion | null) => {
    setMotions((current) => {
      const next = new Map(current);
      if (motion === null) next.delete(id);
      else next.set(id, motion);
      return next;
    });
  }, []);
  // endMotion は、動きが終わった印を外す。残すと、行やペインを描き直したとき（別のワークスペースへ移したときなど）に
  // 同じ動きがもう一度出る。そのあいだに別の動きへ替わっていれば、それは残す。
  const endMotion = useCallback((id: string, motion: SessionMotion) => {
    setMotions((current) => {
      if (current.get(id) !== motion) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => (current.some((toast) => toast.id === id) ? current.filter((toast) => toast.id !== id) : current));
  }, []);

  const closeSession = useCallback((id: string, { offersUndo }: { offersUndo: boolean }) => {
    if (closingIds.current.has(id)) return;
    closingIds.current.add(id);
    placements.current.set(id, splitPlacementOf(groups.current, id));
    void (async () => {
      const result = await close(id);
      closingIds.current.delete(id);
      if (result.kind !== "undoable") placements.current.delete(id);
      else if (offersUndo) setToasts((current) => [...current.filter((toast) => toast.id !== id), result.closed]);
    })();
  }, [close]);

  const undoClose = useCallback(async (id?: string) => {
    const target = id ?? latestUndoable(closed, Date.now())?.id ?? closed[0]?.id;
    if (target === undefined) return;
    dismissToast(target);
    if (!(await undoCloseOnEngine(target))) return;
    const placement = placements.current.get(target) ?? null;
    placements.current.delete(target);
    const drawn = markCommitted();
    setMotion(target, "restored");
    splitView.dispatch({ type: "restore", sessionId: target, placement });
    revealTerminal();
    await drawn;
    await sessionMotionsSettled(target, "restored");
    endMotion(target, "restored");
  }, [closed, dismissToast, endMotion, markCommitted, revealTerminal, setMotion, splitView, undoCloseOnEngine]);

  // 時間が過ぎたか、ほかの画面が戻したものの知らせは消す。
  useEffect(() => {
    setToasts((current) => {
      const listed = current.filter((toast) => closed.some((session) => session.id === toast.id));
      return listed.length === current.length ? current : listed;
    });
  }, [closed]);

  const closing = useMemo<SessionClosing>(() => ({
    closeSession,
    motionOf: (id) => motions.get(id),
  }), [closeSession, motions]);

  return {
    closing,
    toasts,
    dismissToast,
    canUndo: closed.length > 0,
    undoClose,
  };
}
