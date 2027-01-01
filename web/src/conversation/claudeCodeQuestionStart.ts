import { claudeCodeChosenOption } from "./claudeCodeChosenOption";
import { claudeCodeQuestionRows } from "./claudeCodeQuestionRows";
import type { ConversationQuestion } from "./conversationBlocks";
import { hasSameWords } from "./screenWords";

// isPastQuestionStart は、ターミナルの画面（1画面ぶんの文字）の問い questions に、もう手が付いていて、始めから答えるキーを
// 送れないかを返す。送れないのは、次のどれかのときである。
// - 出ているのが最初の問いでない。番号のキーが、別の問いへの答えになる。
// - 答えを選んである。いくつも選べる問いでは、番号のキーがその選択肢を外す。
// - ❯ が自分で書く欄にある。番号のキーが、文字として入る（2.1.358 で確認）。
//
// 見出しの無い前のバージョンなど、読めない画面では false を返す。
export function isPastQuestionStart(screenText: string, questions: readonly ConversationQuestion[]): boolean {
  const shown = claudeCodeQuestionRows(screenText);
  const first = questions[0];
  if (shown === null || first === undefined) return false;
  const answered = shown.tabs?.some((tab) => tab.endsWith("✔")) === true || shown.options.some(({ checked }) => checked === true);
  // 自分で書く欄は、Claude Code が選択肢のすぐ後ろに足す。
  const onOwnAnswer = claudeCodeChosenOption(screenText)?.number === first.options.length + 1;
  return answered || onOwnAnswer || !hasSameWords(shown.question.join(""), first.text);
}
