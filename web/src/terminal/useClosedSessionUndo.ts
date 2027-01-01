import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SplitPlacement } from "../splitView/splitPlacement";
import { splitPlacementOf } from "../splitView/splitGroups";
import { restoresBySplit } from "../splitView/splitPlacement";
import type { SplitViewController } from "../splitView/useSplitView";
import { useStillInUse } from "../ui/useStillInUse";
import { keepStillClosed, latestUndoable, noticeUndoUntil, withoutSessions, type ClosedSessionsNotice } from "./closedSessions";
import type { SessionClosing } from "./sessionClosingContext";
import { sessionMotionsSettled, type SessionMotion } from "./sessionMotion";
import type { TerminalSessionsState } from "./sessions";

const noMotions: ReadonlyMap<string, SessionMotion> = new Map();
const noNotices: readonly ClosedSessionsNotice[] = [];
const noSessionIds: ReadonlySet<string> = new Set();

// useClosedSessionUndo は、画面でセッションを閉じる操作と、それを取り消す操作をまとめる。
// 閉じるときは動かさずにすぐ閉じ、エンジンが戻せるように持っていれば、確かめてから閉じたときも知らせ（toast）を
// 出す。続けて閉じたものの知らせは並べて出し、前の知らせを置き換えない。「すべて閉じる」は1つの知らせにまとめる。
// 取り消しが上限や通信の失敗で断られたら、知らせを出し直す。エンジンはまだ持っているので、空きを作ってからもう一度押せる。
// 分割表示のどこにいたかを覚えておき、取り消すと同じ位置に戻して、戻ったことを動きで見せる。
export function useClosedSessionUndo({ terminalSessions, splitView, runTarget, revealTerminal }: {
  terminalSessions: Pick<TerminalSessionsState, "sessions" | "close" | "closeAll" | "undoClose" | "closed">;
  splitView: Pick<SplitViewController, "groups" | "dispatch">;
  runTarget: string | null;
  // revealTerminal は、戻したセッションを見せるために、ターミナルの画面を出す。
  revealTerminal: () => void;
}) {
  const { sessions, close, closeAll: closeAllOnEngine, undoClose: undoCloseOnEngine, closed } = terminalSessions;
  const [motions, setMotions] = useState(noMotions);
  // 新しく閉じたものを後ろに足す。知らせは閉じた順に並ぶ。
  const [notices, setNotices] = useState(noNotices);
  // 閉じる要求を送って答えを待っているセッション。× を続けて押しても、要求を重ねない。
  const closingIds = useRef(new Set<string>());
  // 戻すよう頼んで答えを待っているセッション。undoing はそのあいだ知らせに出さないため、undoingIds は、描き直す前に
  // 続けて押されても同じ要求を重ねないために持つ。
  const [undoing, setUndoing] = useState(noSessionIds);
  const undoingIds = useRef(new Set<string>());
  // 閉じる直前の分割の位置。戻すときに使う。ID はエンジンをまたいでも重ならない。
  const placements = useRef(new Map<string, SplitPlacement | null>());
  // 「すべて閉じる」の知らせの ID の通し番号。続けて閉じても、知らせを取り違えない。
  const closeAllSerial = useRef(0);
  const groups = useRef(splitView.groups);
  groups.current = splitView.groups;

  // 知らせと動きは、選んでいるリモートセッションのものだけを出す。
  const [shownRunTarget, setShownRunTarget] = useState(runTarget);
  if (shownRunTarget !== runTarget) {
    setShownRunTarget(runTarget);
    setNotices(noNotices);
    setMotions(noMotions);
  }
  // 閉じる・戻す答えを待つあいだに選び直していたら、知らせも動きも、今の画面には出さない。
  const runTargetStillShown = useStillInUse(runTarget);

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

  const showNotice = useCallback((notice: ClosedSessionsNotice) => {
    setNotices((current) => [...current.filter((shown) => shown.id !== notice.id), notice]);
  }, []);
  const dismissNotice = useCallback((id: string) => {
    setNotices((current) => (current.some((notice) => notice.id === id) ? current.filter((notice) => notice.id !== id) : current));
  }, []);
  const rememberPlacement = useCallback((id: string) => {
    placements.current.set(id, splitPlacementOf(groups.current, id));
  }, []);

  const closeSession = useCallback((id: string) => {
    if (closingIds.current.has(id)) return;
    closingIds.current.add(id);
    rememberPlacement(id);
    void (async () => {
      const result = await close(id);
      closingIds.current.delete(id);
      if (result.kind !== "undoable") placements.current.delete(id);
      else if (runTargetStillShown()) showNotice({ id, sessions: [result.closed] });
    })();
  }, [close, rememberPlacement, runTargetStillShown, showNotice]);

  const closeAll = useCallback(async () => {
    for (const session of sessions) rememberPlacement(session.id);
    const held = await closeAllOnEngine();
    for (const session of sessions) {
      if (!held.some((closedSession) => closedSession.id === session.id)) placements.current.delete(session.id);
    }
    if (held.length === 0 || !runTargetStillShown()) return;
    closeAllSerial.current += 1;
    showNotice({ id: `all-${closeAllSerial.current}`, sessions: held });
  }, [closeAllOnEngine, rememberPlacement, runTargetStillShown, sessions, showNotice]);

  // bringBack は、エンジンが戻したセッションを分割表示の元の位置に置き、ターミナルの画面を出して、戻った動きを見せる。
  const bringBack = useCallback(async (ids: readonly string[]) => {
    for (const restore of restoresBySplit(ids, (id) => placements.current.get(id) ?? null)) {
      splitView.dispatch({ type: "restore", ...restore });
    }
    for (const id of ids) placements.current.delete(id);
    if (!runTargetStillShown()) return;
    const drawn = markCommitted();
    for (const id of ids) setMotion(id, "restored");
    revealTerminal();
    await drawn;
    await Promise.all(ids.map(async (id) => {
      await sessionMotionsSettled(id, "restored");
      endMotion(id, "restored");
    }));
  }, [endMotion, markCommitted, revealTerminal, runTargetStillShown, setMotion, splitView]);

  // endUndoing は、答えの来たセッションを、また知らせに出せるようにする。
  const endUndoing = useCallback((ids: readonly string[]) => {
    for (const id of ids) undoingIds.current.delete(id);
    setUndoing(new Set(undoingIds.current));
  }, []);

  // undoSessions は、エンジンへ1つずつ戻すよう頼み、戻ったものをまとめて見せる。頼んでいるあいだは知らせに出さない。
  // 断られたものは、まだ戻せるなら、元の並びと期限のまま知らせに残る。
  const undoSessions = useCallback(async (ids: readonly string[]) => {
    const asked = ids.filter((id) => !undoingIds.current.has(id));
    if (asked.length === 0) return;
    for (const id of asked) undoingIds.current.add(id);
    setUndoing(new Set(undoingIds.current));

    const restored: string[] = [];
    const failed: string[] = [];
    for (const id of asked) {
      const result = await undoCloseOnEngine(id);
      if (result === "failed") {
        failed.push(id);
        continue;
      }
      // 残りの答えを待たずに外す。戻ったものをまた閉じたときに、その知らせを隠したり消したりしないためである。
      setNotices((current) => withoutSessions(current, new Set([id])));
      endUndoing([id]);
      if (result === "restored") restored.push(id);
    }
    if (failed.length > 0) {
      // 答えを待つあいだに期限が過ぎた知らせは、出し直してもすぐ消えるので、ここで消す。
      const answeredAt = Date.now();
      setNotices((current) => current.filter((notice) => noticeUndoUntil(notice) > answeredAt));
      endUndoing(failed);
    }
    if (restored.length > 0) await bringBack(restored);
  }, [bringBack, endUndoing, undoCloseOnEngine]);

  // undoClose は、閉じたセッションを1つ戻す。ID が無ければ、いちばん新しく閉じたものを戻す（ショートカットとコマンド検索）。
  const undoClose = useCallback(async (id?: string) => {
    const notAsked = closed.filter((session) => !undoingIds.current.has(session.id));
    const target = id ?? latestUndoable(notAsked, Date.now())?.id ?? notAsked[0]?.id;
    if (target !== undefined) await undoSessions([target]);
  }, [closed, undoSessions]);

  // undoNotice は、知らせに載っているセッションを全部戻す。
  const undoNotice = useCallback(async (noticeId: string) => {
    const notice = notices.find((shown) => shown.id === noticeId);
    if (notice !== undefined) await undoSessions(notice.sessions.map((session) => session.id));
  }, [notices, undoSessions]);

  // 時間が過ぎたか、ほかの画面が戻したセッションは、知らせから外す。
  useEffect(() => {
    setNotices((current) => keepStillClosed(current, closed));
  }, [closed]);

  const closing = useMemo<SessionClosing>(() => ({
    closeSession,
    closeAll,
    motionOf: (id) => motions.get(id),
  }), [closeAll, closeSession, motions]);

  const shownNotices = useMemo(() => withoutSessions(notices, undoing), [notices, undoing]);

  return {
    closing,
    notices: shownNotices,
    dismissNotice,
    undoNotice,
    canUndo: closed.length > 0,
    undoClose,
  };
}
