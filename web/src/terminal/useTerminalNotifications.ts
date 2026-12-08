import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { isUserAway } from "../ui/userAway";
import { subscribeAndroidNotificationOpened } from "../android/native";
import { sessionIdFromNotificationTag } from "./notificationTags";
import { primeNotificationSound } from "./notificationSound";
import { announceSessionNotification, closeSessionNotification } from "./sessionNotificationAnnouncement";
import { mainProgramState, nextTerminalNotification, programMovedOn, type ProgramStateSeen, type UnreadSessions } from "./terminalNotifications";
import { useOpenNotifiedSession } from "./useOpenNotifiedSession";

// useTerminalNotifications turns notificationVersion changes into unread marks,
// sounds and browser notifications. A pane the user is looking at never
// becomes unread; a hidden or background pane does, until it is focused.
// ミュートしたセッションは、未読にも音にも通知にもならない。返す未読には、ユーザーが手で付けた未読の印
// （markedUnread）も入る。通知は、プログラムが作業を始め直したときにも取り下げる。
export function useTerminalNotifications(
  sessions: TerminalSession[],
  { activeSessionId, t, onOpenSession }: { activeSessionId: string | null; t: Translate; onOpenSession: (id: string) => void },
): UnreadSessions {
  const seen = useRef(new Map<string, number>());
  // programStates は、セッションごとに、通知が従うプログラムの状態を、前に見たときのまま持つ。
  const programStates = useRef(new Map<string, ProgramStateSeen>());
  // muted は、前に見たときミュートしていたセッションである。ミュートした時点で、出ている通知を取り下げる。
  const muted = useRef(new Set<string>());
  const activeSession = useRef(activeSessionId);
  const openSession = useRef(onOpenSession);
  const [unread, setUnread] = useState<Set<string>>(() => new Set());
  const openNotifiedSession = useOpenNotifiedSession(sessions, t, onOpenSession);
  // A tapped Android notification can arrive before the session list has
  // loaded (the app was closed or the page reloaded); it opens once it can.
  const [tappedSessionId, setTappedSessionId] = useState<string | null>(null);
  activeSession.current = activeSessionId;
  openSession.current = onOpenSession;

  useEffect(() => subscribeAndroidNotificationOpened((tag) => setTappedSessionId(sessionIdFromNotificationTag(tag))), []);

  useEffect(() => {
    if (tappedSessionId === null || !sessions.some((session) => session.id === tappedSessionId)) return;
    setTappedSessionId(null);
    openSession.current(tappedSessionId);
  }, [sessions, tappedSessionId]);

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
    const id = activeSession.current;
    if (id === null || isUserAway()) return;
    // Seen in the terminal, so the system's notification centre need not keep it.
    closeSessionNotification(id);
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
    const currentIds = new Set(sessions.map((session) => session.id));
    for (const id of seen.current.keys()) {
      if (currentIds.has(id)) continue;
      seen.current.delete(id);
      programStates.current.delete(id);
      muted.current.delete(id);
      closeSessionNotification(id);
    }
    for (const session of sessions) {
      const previousProgram = programStates.current.get(session.id);
      programStates.current.set(session.id, mainProgramState(session));
      const mutedNow = session.muted === true && !muted.current.has(session.id);
      if (session.muted === true) muted.current.add(session.id);
      else muted.current.delete(session.id);
      if (mutedNow || programMovedOn(previousProgram, session)) closeSessionNotification(session.id);
      const previous = seen.current.get(session.id);
      seen.current.set(session.id, session.notificationVersion ?? 0);
      if (previous === undefined || session.muted === true) continue;
      const notification = nextTerminalNotification(t, session, previous);
      if (notification === null) continue;
      const away = isUserAway();
      if (away || session.id !== activeSession.current) {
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
      announceSessionNotification({ sessionId: session.id, notification, openNotifiedSession });
    }
    // 閉じたセッションと、ミュートしたセッションの未読は消す。ミュートは未読の数を止めるためである。
    const counted = new Set(sessions.filter((session) => session.muted !== true).map((session) => session.id));
    setUnread((current) => {
      if ([...current].every((id) => counted.has(id))) return current;
      return new Set([...current].filter((id) => counted.has(id)));
    });
  }, [sessions, t, openNotifiedSession]);

  return useMemo(() => {
    const marked = sessions.filter((session) => session.markedUnread === true && !unread.has(session.id));
    return marked.length === 0 ? unread : new Set([...unread, ...marked.map((session) => session.id)]);
  }, [sessions, unread]);
}
