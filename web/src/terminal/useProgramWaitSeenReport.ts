import { useCallback, useEffect, useRef } from "react";
import { reportProgramWaitSeenToAndroid } from "../android/native";
import type { TerminalSession } from "../api/terminalSessions";
import { isUserAway } from "../ui/userAway";
import { terminalNotificationTags } from "./notificationTags";

// useProgramWaitSeenReport は、表示しているセッションでプログラムがユーザーを待っていることを、Android のアプリへ
// 知らせる。アプリは、見ていない待ちだけを、離れるときに通知する（BlockedProgramWaits）。離れる瞬間にも、この画面は
// 見えなくなるまで表示中と答えるので、見たと数えるかどうかはアプリが決める。
//
// 一覧を読むたびに知らせる。リモートセッションの待ちは、アプリより先にこの画面が知ることがあり、アプリがまだ知らない
// 待ちを知らせても、アプリは何も覚えないためである。
export function useProgramWaitSeenReport({ runTarget, sessions, activeSessionId }: {
  runTarget: string | null;
  sessions: TerminalSession[];
  activeSessionId: string | null;
}): void {
  const latest = useRef({ runTarget, sessions, activeSessionId });
  latest.current = { runTarget, sessions, activeSessionId };

  const report = useCallback(() => {
    const { runTarget: engine, sessions: listed, activeSessionId: id } = latest.current;
    if (id === null || isUserAway()) return;
    if (listed.find((session) => session.id === id)?.mainProgramStatus?.state !== "blocked") return;
    for (const tag of terminalNotificationTags({ runTarget: engine, sessionId: id })) reportProgramWaitSeenToAndroid(tag);
  }, []);

  useEffect(report, [report, sessions, activeSessionId]);

  useEffect(() => {
    window.addEventListener("focus", report);
    document.addEventListener("visibilitychange", report);
    return () => {
      window.removeEventListener("focus", report);
      document.removeEventListener("visibilitychange", report);
    };
  }, [report]);
}
