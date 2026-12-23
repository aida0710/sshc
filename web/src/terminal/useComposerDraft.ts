import { useCallback, useState } from "react";
import { composerDraftOf, keepComposerDraft } from "./composerDrafts";

// useComposerDraft は、セッションの入力欄の文を持つ。文は composerDrafts に写し、そのセッションをもう一度開いたときの
// 初めの値にする。runTarget と sessionId は、ターミナルが出ているあいだ変わらない（TerminalView の key）。
export function useComposerDraft({ runTarget, sessionId }: { runTarget: string | null; sessionId: string }): [string, (text: string) => void] {
  const [text, setText] = useState(() => composerDraftOf({ runTarget, sessionId }));
  const changeText = useCallback((next: string) => {
    setText(next);
    keepComposerDraft({ runTarget, sessionId }, next);
  }, [runTarget, sessionId]);
  return [text, changeText];
}
