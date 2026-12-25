import { useEffect, useState } from "react";
import { claudeCodeShownQuestion } from "./claudeCodeShownQuestion";
import type { ConversationQuestion } from "./conversationBlocks";
import type { TerminalScreen } from "./terminalScreen";

// useShownQuestion は、ターミナルの画面に出ている問いを、報告の文 message と合わせて読む。読めないあいだは null。会話の
// 記録に無い問いを待っているあいだだけ message を渡し、ほかのときは null を渡す。画面は報告より遅れて描かれるので、
// 描くたびに読み直す。screen は、描画のたびに作り直さないものを渡す。
export function useShownQuestion(screen: Pick<TerminalScreen, "watchRedraws" | "shownText"> | undefined, message: string | null): ConversationQuestion | null {
  const [question, setQuestion] = useState<ConversationQuestion | null>(null);
  useEffect(() => {
    if (screen === undefined || message === null) {
      setQuestion(null);
      return;
    }
    const readAgain = () => {
      const read = claudeCodeShownQuestion(screen.shownText(), message);
      setQuestion((shown) => JSON.stringify(shown) === JSON.stringify(read) ? shown : read);
    };
    readAgain();
    return screen.watchRedraws(readAgain);
  }, [screen, message]);
  return question;
}
