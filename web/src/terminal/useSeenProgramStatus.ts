import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { isUserAway } from "../ui/userAway";
import type { SeenProgramStatus } from "./programStatus";
import { settledProgramStatus } from "./settledProgramStatus";

// SeenProgramStatusByRunTarget は、sshc エンジン（null はこのマシン）ごとの SeenProgramStatus である。
export type SeenProgramStatusByRunTarget = ReadonlyMap<string | null, SeenProgramStatus>;

const noneSeen: SeenProgramStatus = new Map();

// seenOn は、エンジン runTarget のセッションのうち、このブラウザが見た記録である。
export function seenOn(byRunTarget: SeenProgramStatusByRunTarget, runTarget: string | null): SeenProgramStatus {
  return byRunTarget.get(runTarget) ?? noneSeen;
}

// useSeenProgramStatus remembers, per session, the newest program status this
// browser has shown with the session on screen and the person looking: when
// the session is opened, when its status changes while it is open, and when
// the page comes back into view. Like unread notifications, it is this
// browser's own and starts empty on load.
//
// 見た記録はエンジンごとに分けて持つ。リモートセッションを切り替えても、前のエンジンで見た記録は残り、状態ごとの
// 並びがほかのエンジンのセッションを出すときに使う。閉じたセッションの記録は、そのエンジンの一覧を読み終えた
// ときに消す。読み終える前の一覧は、前のエンジンのものか空なので、それで消すと見た記録を失う。
export function useSeenProgramStatus({ sessions, sessionsLoaded, activeSessionId, runTarget }: {
  sessions: TerminalSession[];
  sessionsLoaded: boolean;
  activeSessionId: string | null;
  runTarget: string | null;
}): SeenProgramStatusByRunTarget {
  const [seen, setSeen] = useState<SeenProgramStatusByRunTarget>(() => new Map());
  const current = useRef({ sessions, activeSessionId, runTarget });
  current.current = { sessions, activeSessionId, runTarget };

  const markActiveSeen = useCallback(() => {
    const { sessions: listed, activeSessionId: id, runTarget: target } = current.current;
    if (id === null || isUserAway()) return;
    const active = listed.find((session) => session.id === id);
    const version = active === undefined ? undefined : settledProgramStatus(active)?.version;
    if (version === undefined) return;
    setSeen((before) => {
      const onTarget = seenOn(before, target);
      if ((onTarget.get(id) ?? 0) >= version) return before;
      return new Map(before).set(target, new Map(onTarget).set(id, version));
    });
  }, []);

  useEffect(() => {
    markActiveSeen();
    if (!sessionsLoaded) return;
    // A closed session's versions are never compared again.
    const ids = new Set(sessions.map((session) => session.id));
    setSeen((before) => {
      const onTarget = seenOn(before, runTarget);
      if ([...onTarget.keys()].every((id) => ids.has(id))) return before;
      return new Map(before).set(runTarget, new Map([...onTarget].filter(([id]) => ids.has(id))));
    });
  }, [sessions, sessionsLoaded, activeSessionId, runTarget, markActiveSeen]);

  useEffect(() => {
    window.addEventListener("focus", markActiveSeen);
    document.addEventListener("visibilitychange", markActiveSeen);
    return () => {
      window.removeEventListener("focus", markActiveSeen);
      document.removeEventListener("visibilitychange", markActiveSeen);
    };
  }, [markActiveSeen]);

  return seen;
}
