import { useCallback, useEffect, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";

type SessionOnRunTarget = { runTarget: string | null; sessionId: string };

// useShowSessionOnRunTarget は、状態ごとの並びの行を押したときに、そのセッションを開く。ほかの sshc エンジンの
// セッションなら、まずそのエンジンを選び、一覧を読み終えてから開く。分割表示とセッションの選択はエンジンごとに
// あるので、選び替える前に開くと、前のエンジンの選択として残ってしまう。読み終えた一覧に無ければ（閉じられて
// いた）、何もしない。そのときはエンジンを選んだときのいつもの動きで、前に開いていたセッションが出る。
export function useShowSessionOnRunTarget({ runTarget, sessions, sessionsLoaded, showSession, selectRunTarget }: {
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  sessionsLoaded: boolean;
  showSession: (id: string) => void;
  // selectRunTarget は、画面が使うエンジンを替える。保存していない下書きを残すと決めて替えなかったときは false。
  selectRunTarget: (runTarget: string | null) => boolean;
}): (target: SessionOnRunTarget) => void {
  const [pending, setPending] = useState<SessionOnRunTarget | null>(null);

  useEffect(() => {
    if (pending === null || pending.runTarget !== runTarget || !sessionsLoaded) return;
    setPending(null);
    if (sessions.some((session) => session.id === pending.sessionId)) showSession(pending.sessionId);
  }, [pending, runTarget, sessions, sessionsLoaded, showSession]);

  return useCallback((target: SessionOnRunTarget) => {
    if (target.runTarget === runTarget) {
      setPending(null);
      showSession(target.sessionId);
      return;
    }
    if (selectRunTarget(target.runTarget)) setPending(target);
  }, [runTarget, selectRunTarget, showSession]);
}
