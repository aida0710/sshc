import type { TerminalSessionList } from "../api/terminalSessions";

// ClosedSession は、閉じたが、エンジンが持っていてまだ戻せるセッションである。undoUntil は、戻せなくなる時刻
// （Date.now() の値）。エンジンは残りの秒数で答えるので、受け取った時刻に足して求める。
export type ClosedSession = { id: string; title: string; undoUntil: number };

// closedSessionsOf は、一覧の答えにある閉じたセッションを、新しく閉じた順に返す。
export function closedSessionsOf(listed: TerminalSessionList, receivedAt: number): ClosedSession[] {
  return (listed.closed ?? []).map((closed) => ({ id: closed.id, title: closed.title, undoUntil: receivedAt + closed.undoSeconds * 1000 }));
}

// latestUndoable は、now の時点でまだ戻せる閉じたセッションのうち、いちばん新しく閉じたものである。無ければ null。
export function latestUndoable(closed: readonly ClosedSession[], now: number): ClosedSession | null {
  return closed.find((session) => session.undoUntil > now) ?? null;
}
