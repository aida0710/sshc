import { isClaudeCodeQuestionShown } from "./claudeCodeQuestionScreen";

// chosenOptionRow は、問いの選択肢のうち、❯ が付いているもの（Enter で決まるもの）の1行目である。左右に分けたペインでは、
// 隣のペインの文字が前後に混ざるので、行の途中からも読み、境目の線の先は読まない。UTF-8 でないロケールの tmux は "❯" を
// "_" と描く。
const chosenOptionRow = /[❯_] +(?<number>\d+)\. (?<label>[^│┃║]*)/u;

// ChosenOption は、❯ が付いている選択肢である。number は画面の番号（1 から）、shownLabel は文の1行目で、折り返した続きは
// 含めない。自分で書く欄に文が打ってあれば、shownLabel はその文になる。
type ChosenOption = { number: number; shownLabel: string };

// claudeCodeChosenOption は、ターミナルの画面（1画面ぶんの文字）に出ている Claude Code の問いの、❯ が付いている選択肢を
// 返す。選択肢の一部が省かれる低い画面と、見出しの無い前のバージョンの画面からも読む。問いが出ていないか、❯ が選択肢に
// 付いていなければ null。
export function claudeCodeChosenOption(screenText: string): ChosenOption | null {
  if (!isClaudeCodeQuestionShown(screenText)) return null;
  const chosen = screenText.split("\n").map((row) => chosenOptionRow.exec(row)?.groups).filter((groups) => groups !== undefined).at(-1);
  return chosen === undefined ? null : { number: Number(chosen.number), shownLabel: chosen.label!.trim() };
}
