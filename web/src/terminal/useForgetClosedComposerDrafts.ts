import { useEffect } from "react";
import { forgetComposerDraftsOfClosedSessions, forgetComposerDraftsPastUndo, nextComposerDraftUndoUntil } from "./composerDrafts";
import type { TerminalSessionsState } from "./sessions";

// useForgetClosedComposerDrafts は、閉じたセッションの、入力欄の書きかけの文を消す。取り消せるあいだは残し、戻した
// セッションで続きから打てるようにする。ほかの画面やブラウザで閉じたものも、一覧から消えたときに同じく扱う。
export function useForgetClosedComposerDrafts(runTarget: string | null, { sessions, closed, loaded, maxSessions, remoteRefusal }: Pick<TerminalSessionsState, "sessions" | "closed" | "loaded" | "maxSessions" | "remoteRefusal">): void {
  // loaded は、一覧を読めずに終わったときも真になり、そのとき sessions は空である。エンジンが答えた一覧にはいつも
  // maxSessions があるので、答えた一覧だけで決める。
  const answered = loaded && remoteRefusal === null && maxSessions > 0;
  useEffect(() => {
    if (answered) forgetComposerDraftsOfClosedSessions({ runTarget, openSessionIds: sessions.map((session) => session.id), closed });
  }, [answered, closed, runTarget, sessions]);

  // 取り消せる時間が過ぎたことを、一覧の読み直しに頼らずに知る。別のマシンを選んだあとや、開いているセッションが
  // 無くページが裏にあるあいだは、閉じたセッションのあった一覧を読まないためである。
  useEffect(() => {
    let timer: number | undefined;
    const forgetAtNextDeadline = () => {
      const now = Date.now();
      forgetComposerDraftsPastUndo(now);
      const undoUntil = nextComposerDraftUndoUntil();
      if (undoUntil !== null) timer = window.setTimeout(forgetAtNextDeadline, undoUntil - now);
    };
    forgetAtNextDeadline();
    return () => window.clearTimeout(timer);
  }, [closed, runTarget, sessions]);
}
