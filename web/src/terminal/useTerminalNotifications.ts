import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { isUserAway } from "../ui/userAway";
import { primeNotificationSound } from "./notificationSound";
import { announceSessionNotification, closeSessionNotification, type OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import { mainProgramState, nextTerminalNotification, programMovedOn, type ProgramStateSeen, type UnreadSessions } from "./terminalNotifications";

// useTerminalNotifications turns notificationVersion changes into unread marks,
// sounds and browser notifications. A pane the user is looking at never
// becomes unread; a hidden or background pane does, until it is focused.
// 通知は、プログラムが作業を始め直したときにも取り下げる。
//
// 選んでいる sshc エンジンを替えても、前のエンジンの通知は取り下げない。そのセッションは一覧から消えるが、閉じては
// いない。一覧を読み終えるまで（sessionsLoaded）は、前のエンジンの一覧か空なので、何も読み取らない。
export function useTerminalNotifications(
  sessions: TerminalSession[],
  { sessionsLoaded, activeSessionId, runTarget, t, openNotifiedSession }: {
    sessionsLoaded: boolean;
    activeSessionId: string | null;
    runTarget: string | null;
    t: Translate;
    openNotifiedSession: OpenNotifiedSession;
  },
): UnreadSessions {
  const seen = useRef(new Map<string, number>());
  // programStates は、セッションごとに、通知が従うプログラムの状態を、前に見たときのまま持つ。
  const programStates = useRef(new Map<string, ProgramStateSeen>());
  // watchedRunTarget は、seen と programStates が、どのエンジンのセッションのものか。
  const watchedRunTarget = useRef(runTarget);
  const active = useRef({ runTarget, sessionId: activeSessionId });
  const [unread, setUnread] = useState<Set<string>>(() => new Set());
  active.current = { runTarget, sessionId: activeSessionId };

  useEffect(() => {
    const prime = () => {
      primeNotificationSound();
      window.removeEventListener("pointerdown", prime, true);
      window.removeEventListener("keydown", prime, true);
    };
    window.addEventListener("pointerdown", prime, true);
    window.addEventListener("keydown", prime, true);
    return () => {
      window.removeEventListener("pointerdown", prime, true);
      window.removeEventListener("keydown", prime, true);
    };
  }, []);

  const markActiveRead = useCallback(() => {
    const { runTarget: engine, sessionId: id } = active.current;
    if (id === null || isUserAway()) return;
    // Seen in the terminal, so the system's notification centre need not keep it.
    closeSessionNotification({ runTarget: engine, sessionId: id });
    setUnread((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    markActiveRead();
    window.addEventListener("focus", markActiveRead);
    document.addEventListener("visibilitychange", markActiveRead);
    return () => {
      window.removeEventListener("focus", markActiveRead);
      document.removeEventListener("visibilitychange", markActiveRead);
    };
  }, [activeSessionId, markActiveRead]);

  useEffect(() => {
    if (!sessionsLoaded) return;
    if (watchedRunTarget.current !== runTarget) {
      watchedRunTarget.current = runTarget;
      seen.current.clear();
      programStates.current.clear();
    }
    const currentIds = new Set(sessions.map((session) => session.id));
    for (const id of seen.current.keys()) {
      if (currentIds.has(id)) continue;
      seen.current.delete(id);
      programStates.current.delete(id);
      closeSessionNotification({ runTarget, sessionId: id });
    }
    for (const session of sessions) {
      const notified = { runTarget, sessionId: session.id };
      const previousProgram = programStates.current.get(session.id);
      programStates.current.set(session.id, mainProgramState(session));
      if (programMovedOn(previousProgram, session)) closeSessionNotification(notified);
      const previous = seen.current.get(session.id);
      seen.current.set(session.id, session.notificationVersion ?? 0);
      if (previous === undefined) continue;
      const notification = nextTerminalNotification(t, { runTarget, session }, previous);
      if (notification === null) continue;
      const away = isUserAway();
      if (away || session.id !== active.current.sessionId) {
        setUnread((current) => {
          if (current.has(session.id)) return current;
          const next = new Set(current);
          next.add(session.id);
          return next;
        });
      }
      // Sounds and browser notifications only reach a user who is away;
      // a visible app already shows the unread mark.
      if (!away) continue;
      announceSessionNotification({ notified, notification, openNotifiedSession });
    }
    setUnread((current) => {
      if ([...current].every((id) => currentIds.has(id))) return current;
      return new Set([...current].filter((id) => currentIds.has(id)));
    });
  }, [sessions, sessionsLoaded, runTarget, t, openNotifiedSession]);

  return unread;
}
