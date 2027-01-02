import { useCallback, useEffect, useRef } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { isUserAway } from "../ui/userAway";
import { terminalNotificationTag } from "./notificationTags";
import { claimProgramWait } from "./programWaitClaim";
import type { ProgramStatus } from "./programStatus";
import type { RunTargetActivitySource } from "./sessionActivity";
import { announceSessionNotification, closeSessionNotification, type OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import { blockedProgramNotification } from "./terminalNotifications";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// ProgramWaitSource は、1つの sshc エンジンの、読み終えたセッションの一覧と、このブラウザが見た記録である。
export type ProgramWaitSource = Pick<RunTargetActivitySource, "runTarget" | "sessions" | "seenProgramStatus">;

// KnownSession は、前に読んだときのセッションである。
type KnownSession = {
  notified: SessionOnRunTarget;
  blocked: boolean;
  // handled は、もう知らせない待ちである。このタブが知らせたか見せたか、ほかのタブが受け持っている。1つの待ちは、
  // 状態になった時刻（changedAt）で見分ける。同じ記録が待ちのまま文や進み具合を報告し直しても、この時刻は変わらない。
  handled: { changedAt: string; release: () => void } | null;
};

type WaitingSession = { source: ProgramWaitSource; session: TerminalSession; status: ProgramStatus };

function waitingSessions(sources: readonly ProgramWaitSource[]): WaitingSession[] {
  return sources.flatMap((source) => source.sessions.flatMap((session) => {
    const status = session.mainProgramStatus;
    return status?.state === "blocked" ? [{ source, session, status }] : [];
  }));
}

function wasSeen({ source, session, status }: WaitingSession): boolean {
  return (source.seenProgramStatus.get(session.id) ?? 0) >= status.version;
}

// useBlockedProgramNotifications は、プログラムがユーザーを待っていることを、sshc を見ていないユーザーに知らせる。
// 選んでいるエンジンに加えて、選んでいないエンジン（リモートセッションと、リモートセッションを選んでいるあいだの
// このマシン）も、一覧と印のために読んだ状態から知らせる。通知のためには読まない。知らせるのは次のときである。
//
//   - 見ていないあいだに待ち始めたとき。初めて読んだときにすでに待っていたものは、これまでのことなので数えない。
//   - 別のセッションやページを見ていたあいだに待ち始めたものを、見ないまま sshc を離れたとき。
//
// 1つの待ちは、何度離れても、いくつのタブで開いていても、1回だけ知らせる。待ちが終わったら通知を取り下げる。Android の
// アプリは自分で知らせる（BlockedProgramWatcher）ので、enabled を false にする。
export function useBlockedProgramNotifications(
  sources: readonly ProgramWaitSource[],
  { enabled, t, openNotifiedSession }: { enabled: boolean; t: Translate; openNotifiedSession: OpenNotifiedSession },
): void {
  const known = useRef(new Map<string, KnownSession>());
  const latest = useRef({ sources, t, openNotifiedSession });
  latest.current = { sources, t, openNotifiedSession };

  // handle は、待ちをこのタブが受け持つ。もう扱った待ちなら何もしない。
  const handle = useCallback(({ source, session, status }: WaitingSession, claimed: () => void) => {
    const entry = known.current.get(terminalNotificationTag({ runTarget: source.runTarget, sessionId: session.id }));
    if (entry === undefined || entry.handled?.changedAt === status.changedAt) return;
    entry.handled?.release();
    entry.handled = { changedAt: status.changedAt, release: claimProgramWait({ session: entry.notified, changedAt: status.changedAt }, claimed) };
  }, []);

  const announce = useCallback((waiting: WaitingSession) => {
    handle(waiting, () => {
      const { t: translate, openNotifiedSession: open } = latest.current;
      const { source: { runTarget }, session } = waiting;
      const notification = blockedProgramNotification(translate, { runTarget, session });
      if (notification === null) return;
      announceSessionNotification({ notified: { runTarget, sessionId: session.id }, notification, openNotifiedSession: open });
    });
  }, [handle]);

  useEffect(() => {
    if (!enabled) return;
    const startedWaiting = noteSessions(known.current, sources);
    for (const waiting of waitingSessions(sources)) {
      if (wasSeen(waiting)) handle(waiting, () => undefined);
      else if (isUserAway() && startedWaiting.has(waiting.session)) announce(waiting);
    }
  }, [enabled, sources, handle, announce]);

  useEffect(() => {
    if (!enabled) return;
    const announceUnseen = () => {
      if (!isUserAway()) return;
      for (const waiting of waitingSessions(latest.current.sources)) {
        if (!wasSeen(waiting)) announce(waiting);
      }
    };
    // PC のウィンドウは、見えたままフォーカスを失うことがある。
    document.addEventListener("visibilitychange", announceUnseen);
    window.addEventListener("blur", announceUnseen);
    return () => {
      document.removeEventListener("visibilitychange", announceUnseen);
      window.removeEventListener("blur", announceUnseen);
    };
  }, [enabled, announce]);
}

// noteSessions は、読んだ一覧を known に写し、前に読んだときから待ち始めたセッションを返す。待ちの終わったものは、
// 受け持ちをやめて通知を取り下げる。sources に無いエンジンは、読めなかっただけかもしれないので、そのまま残す。
function noteSessions(known: Map<string, KnownSession>, sources: readonly ProgramWaitSource[]): ReadonlySet<TerminalSession> {
  const startedWaiting = new Set<TerminalSession>();
  for (const { runTarget, sessions } of sources) {
    const listed = new Set(sessions.map((session) => session.id));
    for (const [tag, entry] of known) {
      if (entry.notified.runTarget !== runTarget || listed.has(entry.notified.sessionId)) continue;
      endWait(entry);
      known.delete(tag);
    }
    for (const session of sessions) {
      const notified = { runTarget, sessionId: session.id };
      const tag = terminalNotificationTag(notified);
      const before = known.get(tag);
      const blocked = session.mainProgramStatus?.state === "blocked";
      if (!blocked && before !== undefined) endWait(before);
      known.set(tag, { notified, blocked, handled: blocked ? before?.handled ?? null : null });
      if (blocked && before?.blocked === false) startedWaiting.add(session);
    }
  }
  return startedWaiting;
}

function endWait(entry: KnownSession): void {
  if (!entry.blocked) return;
  entry.handled?.release();
  closeSessionNotification(entry.notified);
}
