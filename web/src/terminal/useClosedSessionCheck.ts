import { useCallback, useMemo } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { isClosedSession, type KnownSessions, type SessionPlace } from "./sessionHistory";
import type { RunTargetSessions } from "./useOtherRunTargetSessions";

function sessionIdsOf(sessions: readonly TerminalSession[]): ReadonlySet<string> {
  return new Set(sessions.map((session) => session.id));
}

// useClosedSessionCheck は、セッションの履歴が飛ばす、閉じたと分かっているセッションの見分け方である。
// 画面が出しているエンジンの一覧と、ほかのエンジンのうち読んでいるものの一覧から決める。
export function useClosedSessionCheck({ engines, runTarget, sessions, listed, others }: {
  // engines は、リモートセッションに足してある接続先。一覧をまだ読んでいなければ null。
  engines: readonly string[] | null;
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  // listed は、画面が出しているエンジンが一覧を答えた（断っていない）か。
  listed: boolean;
  others: readonly RunTargetSessions[];
}): (place: SessionPlace) => boolean {
  const known = useMemo((): KnownSessions => ({
    engines,
    shown: { runTarget, sessionIds: sessionIdsOf(sessions), listed },
    others: new Map(others.map((other) => [other.runTarget, sessionIdsOf(other.sessions)])),
  }), [engines, listed, others, runTarget, sessions]);
  return useCallback((place: SessionPlace) => isClosedSession(place, known), [known]);
}
