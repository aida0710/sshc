import { useEffect, useState } from "react";
import { claudeCodeTurnOnScreen, type ClaudeCodeTurn } from "./claudeCodeTurnScreen";
import type { TerminalScreen } from "./terminalScreen";

// useClaudeCodeTurn は、ターミナルが描くたびに、作業中の Claude Code の進み具合を画面から読む。読めないあいだは null。
// Claude Code が作業中と報告しているあいだだけ screen を渡す。渡さないあいだは読まない。screen は、描画のたびに
// 作り直さないものを渡す。
export function useClaudeCodeTurn(screen: Pick<TerminalScreen, "watchRedraws" | "shownCells"> | undefined): ClaudeCodeTurn | null {
  const [turn, setTurn] = useState<ClaudeCodeTurn | null>(null);
  useEffect(() => {
    if (screen === undefined) {
      setTurn(null);
      return;
    }
    const readAgain = () => {
      const read = claudeCodeTurnOnScreen(screen.shownCells());
      // 印の動きだけの描き直しも届く。読めたものが同じなら、描き直さない。
      setTurn((shown) => sameTurn(shown, read) ? shown : read);
    };
    readAgain();
    return screen.watchRedraws(readAgain);
  }, [screen]);
  return turn;
}

function sameTurn(left: ClaudeCodeTurn | null, right: ClaudeCodeTurn | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
