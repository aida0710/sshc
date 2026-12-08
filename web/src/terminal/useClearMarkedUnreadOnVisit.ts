import { useCallback, useEffect, useRef } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { isUserAway } from "../ui/userAway";

// useClearMarkedUnreadOnVisit は、ユーザーが手で付けた未読の印（markedUnread）を、そのセッションを次に見たときに
// 外す。次に見たとは、そのセッションを開いたときと、開いたまま sshc の画面へ戻ってきたときである。見ているセッション
// に印を付けても、一覧が変わっただけでは外さない。あとで戻るための印なので、付けた直後に消えては困るためである。
export function useClearMarkedUnreadOnVisit(
  sessions: TerminalSession[],
  { activeSessionId, onMarkRead }: { activeSessionId: string | null; onMarkRead: (id: string) => void },
): void {
  const latest = useRef({ sessions, activeSessionId, onMarkRead });
  latest.current = { sessions, activeSessionId, onMarkRead };

  const clearActiveMark = useCallback(() => {
    const { sessions: current, activeSessionId: id, onMarkRead: markRead } = latest.current;
    if (id === null || isUserAway()) return;
    if (current.some((session) => session.id === id && session.markedUnread === true)) markRead(id);
  }, []);

  useEffect(() => {
    clearActiveMark();
  }, [activeSessionId, clearActiveMark]);

  useEffect(() => {
    window.addEventListener("focus", clearActiveMark);
    document.addEventListener("visibilitychange", clearActiveMark);
    return () => {
      window.removeEventListener("focus", clearActiveMark);
      document.removeEventListener("visibilitychange", clearActiveMark);
    };
  }, [clearActiveMark]);
}
