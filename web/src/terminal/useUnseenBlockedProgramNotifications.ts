import { useEffect, useRef } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { notificationsComeFromAndroid } from "../ui/browserNotifications";
import type { SeenProgramStatus } from "./programStatus";
import { announceBlockedProgram } from "./sessionNotificationAnnouncement";
import { blockedProgramNotification } from "./terminalNotifications";
import { useOpenNotifiedSession } from "./useOpenNotifiedSession";

// useUnseenBlockedProgramNotifications notifies a person who leaves sshc about programs that started waiting while they
// were on another session or page. Only the sidebar told them, and a notification comes only for a change with sshc out
// of sight (useBlockedProgramNotifications, Android's BlockedProgramWatcher), so nothing else will: the program just
// goes on waiting. A status is announced once, however many times the person comes and goes, and Android keeps to one
// for a wait it has announced.
// 1つの待ちは、状態になった時刻（changedAt）で見分ける。同じ記録が待ちのまま文や進み具合を報告し直すと版は進むが、
// この時刻は変わらないので、同じ待ちをもう一度知らせない。
export function useUnseenBlockedProgramNotifications(
  sessions: TerminalSession[],
  seen: SeenProgramStatus,
  { t, onOpenSession }: { t: Translate; onOpenSession: (id: string) => void },
): void {
  const openNotifiedSession = useOpenNotifiedSession(sessions, t, onOpenSession);
  const latest = useRef({ sessions, seen, t, openNotifiedSession });
  latest.current = { sessions, seen, t, openNotifiedSession };
  // announced は、セッションごとに、知らせた待ちの changedAt。
  const announced = useRef(new Map<string, string>());

  useEffect(() => {
    function announceUnseen() {
      const { sessions: current, seen: seenNow, t: translate, openNotifiedSession: open } = latest.current;
      for (const session of current) {
        const notification = blockedProgramNotification(translate, session);
        const status = session.mainProgramStatus;
        if (notification === null || status === undefined) continue;
        if ((seenNow.get(session.id) ?? 0) >= status.version || announced.current.get(session.id) === status.changedAt) continue;
        announced.current.set(session.id, status.changedAt);
        announceBlockedProgram({ sessionId: session.id, notification, openNotifiedSession: open });
      }
    }
    function announceOnHiding() {
      if (document.hidden) announceUnseen();
    }
    // A PC's window can lose the focus and stay in sight. Android's window loses it for its notification shade, which is
    // not leaving the app.
    function announceOnLosingFocus() {
      if (!document.hasFocus()) announceUnseen();
    }
    const losesFocusByLeaving = !notificationsComeFromAndroid();
    document.addEventListener("visibilitychange", announceOnHiding);
    if (losesFocusByLeaving) window.addEventListener("blur", announceOnLosingFocus);
    return () => {
      document.removeEventListener("visibilitychange", announceOnHiding);
      if (losesFocusByLeaving) window.removeEventListener("blur", announceOnLosingFocus);
    };
  }, []);
}
