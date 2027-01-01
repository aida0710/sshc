import type { KeyBarKey } from "../keybar/keySequences";
import { claudeCodeChosenOption } from "./claudeCodeChosenOption";
import type { TerminalScreen } from "./terminalScreen";

// chosenRedrawLimitMs は、↑・↓ を送ってから、Claude Code が ❯ を移して描き直すまで待つ上限である。描き直しは数十ミリ秒で
// 来る。
const chosenRedrawLimitMs = 3000;

// QuestionTerminal は、問いを出している Claude Code のターミナルである。
export type QuestionTerminal = {
  screen: Pick<TerminalScreen, "redrawn" | "shownText">;
  sendKey: (key: KeyBarKey) => void;
};

// moveChosenOption は、問いの画面の ❯ を、いまある所から number 番（1 から）の選択肢へ ↑・↓ で移し、移ったかを返す。
// ❯ は、ターミナルで動かしてあることがある。自分で書く欄に何行も打ってあると、↑ は欄の中を動くだけで、❯ は移らない。
export async function moveChosenOption({ screen, sendKey }: QuestionTerminal, number: number): Promise<boolean> {
  const chosenNumber = () => claudeCodeChosenOption(screen.shownText())?.number;
  const from = chosenNumber();
  if (from === undefined) return false;
  if (from === number) return true;
  const moved = screen.redrawn(chosenRedrawLimitMs, () => chosenNumber() === number);
  for (let sent = 0; sent < Math.abs(number - from); sent += 1) sendKey({ key: from < number ? "ArrowDown" : "ArrowUp" });
  return moved;
}
