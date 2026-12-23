import { useCallback, useRef } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { useToast } from "../ui/useToast";
import type { OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import type { ShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

// useOpenNotifiedSession は、通知を押したときにすることを返す。セッションを動かしているエンジンを選んで開くか、もう無い
// ことを知らせる。通知は知らせたことより長く残るので、出してから押すまでに、セッションが閉じられたり、リモートセッションが
// 一覧から外されたりしていることがある。
export function useOpenNotifiedSession({ runTarget, sessions, sessionsLoaded, engines, show }: {
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  sessionsLoaded: boolean;
  engines: readonly string[];
  show: ShowSessionOnRunTarget;
}): OpenNotifiedSession {
  const translate = useTranslate();
  const showToast = useToast();
  const latest = useRef({ runTarget, sessions, sessionsLoaded, engines, show, translate, showToast });
  latest.current = { runTarget, sessions, sessionsLoaded, engines, show, translate, showToast };
  return useCallback((notified) => {
    const current = latest.current;
    const sayGone = () => current.showToast(current.translate("terminal.notificationSessionClosed"));
    const engineRemoved = notified.runTarget !== null && !current.engines.includes(notified.runTarget);
    const closed = notified.runTarget === current.runTarget && current.sessionsLoaded
      && !current.sessions.some((session) => session.id === notified.sessionId);
    if (engineRemoved || closed) sayGone();
    else current.show(notified, (outcome) => { if (outcome === "gone") sayGone(); });
  }, []);
}
