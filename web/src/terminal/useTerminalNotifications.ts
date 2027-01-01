import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { isUserAway } from "../ui/userAway";
import { primeNotificationSound } from "./notificationSound";
import { announceSessionNotification, closeSessionNotification, type OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import { noteNotificationVersions, type NotificationVersions } from "./runTargetUnread";
import { mainProgramState, nextTerminalNotification, programMovedOn, type ProgramStateSeen, type UnreadSessions } from "./terminalNotifications";
import type { RunTargetSessions } from "./useOtherRunTargetSessions";

// UnreadByRunTarget は、sshc エンジン（null はこのマシン）ごとの、まだ見ていない通知のあるセッションである。
type UnreadByRunTarget = ReadonlyMap<string | null, UnreadSessions>;

const noUnread: UnreadSessions = new Set();

// unreadAfterRead は、エンジン runTarget の一覧を読み終えたあとの未読である。通知を受けた notified を足し、一覧
// listed に無いセッション（閉じたもの）を除く。変わらなければ、同じものを返す。
function unreadAfterRead(unread: UnreadByRunTarget, { runTarget, listed, notified }: {
  runTarget: string | null;
  listed: NotificationVersions;
  notified: readonly string[];
}): UnreadByRunTarget {
  const before = unread.get(runTarget) ?? noUnread;
  const after = new Set([...before, ...notified].filter((id) => listed.has(id)));
  if (after.size === before.size && notified.every((id) => before.has(id))) return unread;
  return new Map(unread).set(runTarget, after);
}

// useTerminalNotifications turns notificationVersion changes into unread marks,
// sounds and browser notifications. A pane the user is looking at never
// becomes unread; a hidden or background pane does, until it is focused.
// 通知は、プログラムが作業を始め直したときにも取り下げる。返すのは、選んでいる sshc エンジンの未読である。
//
// 見た記録と未読は、エンジンごとに分けて持つ。選んでいるエンジンを替えても、前のエンジンの未読は残り、戻ると印が出る。
// 選んでいないエンジンのセッション（others）が受けた通知は、未読にだけする。そのエンジンを選ぶと、どのセッションが
// 受けたかが印で分かる。
//
// 選んでいる sshc エンジンを替えても、前のエンジンの通知は取り下げない。そのセッションは一覧から消えるが、閉じては
// いない。選んだエンジンの一覧を受け取るまで（listReceived が false）は、何も読み取らない。選んでから断られてばかりの
// あいだの一覧も空なので、それを読み取ると、未読の印と出ている通知を、閉じたセッションのものとして片付けてしまう。
export function useTerminalNotifications(
  sessions: TerminalSession[],
  { listReceived, activeSessionId, runTarget, others, t, openNotifiedSession }: {
    listReceived: boolean;
    activeSessionId: string | null;
    runTarget: string | null;
    others: readonly RunTargetSessions[];
    t: Translate;
    openNotifiedSession: OpenNotifiedSession;
  },
): UnreadSessions {
  const seen = useRef(new Map<string | null, NotificationVersions>());
  // programStates は、セッションごとに、通知が従うプログラムの状態を、前に見たときのまま持つ。
  const programStates = useRef(new Map<string | null, ReadonlyMap<string, ProgramStateSeen>>());
  const active = useRef({ runTarget, sessionId: activeSessionId });
  const [unread, setUnread] = useState<UnreadByRunTarget>(() => new Map());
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
      const before = current.get(engine);
      if (before === undefined || !before.has(id)) return current;
      return new Map(current).set(engine, new Set([...before].filter((other) => other !== id)));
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
  }, [activeSessionId, runTarget, markActiveRead]);

  useEffect(() => {
    if (!listReceived) return;
    const versionsBefore = seen.current.get(runTarget);
    const programsBefore = programStates.current.get(runTarget);
    const { seen: versions } = noteNotificationVersions(versionsBefore, sessions);
    seen.current.set(runTarget, versions);
    programStates.current.set(runTarget, new Map(sessions.map((session) => [session.id, mainProgramState(session)])));
    for (const id of versionsBefore?.keys() ?? []) {
      if (!versions.has(id)) closeSessionNotification({ runTarget, sessionId: id });
    }
    const notifiedUnseen: string[] = [];
    for (const session of sessions) {
      const notified = { runTarget, sessionId: session.id };
      if (programMovedOn(programsBefore?.get(session.id), session)) closeSessionNotification(notified);
      const notification = nextTerminalNotification(t, { runTarget, session }, versionsBefore?.get(session.id));
      if (notification === null) continue;
      const away = isUserAway();
      if (away || session.id !== active.current.sessionId) notifiedUnseen.push(session.id);
      // Sounds and browser notifications only reach a user who is away;
      // a visible app already shows the unread mark.
      if (!away) continue;
      announceSessionNotification({ notified, notification, openNotifiedSession });
    }
    setUnread((current) => unreadAfterRead(current, { runTarget, listed: versions, notified: notifiedUnseen }));
  }, [sessions, listReceived, runTarget, t, openNotifiedSession]);

  useEffect(() => {
    for (const other of others) {
      // 選び直した直後は、選んだエンジンの前の読みがまだ others にある。選んでいるエンジンは、自分の一覧から数える。
      if (other.runTarget === runTarget) continue;
      const { seen: versions, notified } = noteNotificationVersions(seen.current.get(other.runTarget), other.sessions);
      seen.current.set(other.runTarget, versions);
      setUnread((current) => unreadAfterRead(current, { runTarget: other.runTarget, listed: versions, notified }));
    }
  }, [others, runTarget]);

  return unread.get(runTarget) ?? noUnread;
}
