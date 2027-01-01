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

// ClosedSessionsNotice は、1回の閉じる操作の知らせである。1つ閉じたときはそのセッションだけ、「すべて閉じる」は
// 閉じたセッションをまとめて持ち、［取り消す］で全部を戻す。
export type ClosedSessionsNotice = { id: string; sessions: readonly ClosedSession[] };

// noticeUndoUntil は、知らせの中のどれかが戻せなくなる時刻である。知らせはそこで消す。過ぎたあとに押すと、
// 戻せないものが混ざるためである。
export function noticeUndoUntil(notice: ClosedSessionsNotice): number {
  return Math.min(...notice.sessions.map((session) => session.undoUntil));
}

// keepStillClosed は、知らせから、もう閉じていない（戻した、時間が過ぎた、ほかの画面が戻した）セッションを外す。
export function keepStillClosed(notices: readonly ClosedSessionsNotice[], closed: readonly ClosedSession[]): readonly ClosedSessionsNotice[] {
  return filterNoticeSessions(notices, (session) => closed.some((still) => still.id === session.id));
}

// withoutSessions は、知らせから ids のセッションを外す。残った知らせの並びと、戻せなくなる時刻は変えない。
export function withoutSessions(notices: readonly ClosedSessionsNotice[], ids: ReadonlySet<string>): readonly ClosedSessionsNotice[] {
  return filterNoticeSessions(notices, (session) => !ids.has(session.id));
}

// filterNoticeSessions は、知らせのセッションのうち keeps が true を返すものだけを残す。1つも残らない知らせは消す。
// 何も変わらなければ同じ配列を返す。
function filterNoticeSessions(notices: readonly ClosedSessionsNotice[], keeps: (session: ClosedSession) => boolean): readonly ClosedSessionsNotice[] {
  let changed = false;
  const kept: ClosedSessionsNotice[] = [];
  for (const notice of notices) {
    const sessions = notice.sessions.filter(keeps);
    if (sessions.length !== notice.sessions.length) changed = true;
    if (sessions.length > 0) kept.push(sessions.length === notice.sessions.length ? notice : { ...notice, sessions });
  }
  return changed ? kept : notices;
}
