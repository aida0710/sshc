import { useEffect } from "react";
import { forgetComposerDraftsOfClosedSessions } from "./composerDrafts";
import type { TerminalSessionsState } from "./sessions";

// useForgetClosedComposerDrafts は、閉じたセッションの、入力欄の書きかけの文を消す。ほかの画面やブラウザで閉じたものも、
// 一覧から消えたときに消す。
export function useForgetClosedComposerDrafts(runTarget: string | null, { sessions, loaded, maxSessions, remoteRefusal }: Pick<TerminalSessionsState, "sessions" | "loaded" | "maxSessions" | "remoteRefusal">): void {
  // loaded は、一覧を読めずに終わったときも真になり、そのとき sessions は空である。エンジンが答えた一覧にはいつも
  // maxSessions があるので、答えた一覧だけで決める。
  const answered = loaded && remoteRefusal === null && maxSessions > 0;
  useEffect(() => {
    if (answered) forgetComposerDraftsOfClosedSessions({ runTarget, openSessionIds: sessions.map((session) => session.id) });
  }, [answered, runTarget, sessions]);
}
