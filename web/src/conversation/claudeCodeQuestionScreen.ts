// 問いの印は、sshc エンジンが画面から Claude Code の問いを読む印（internal/terminal/claude_code_prompt.go の
// claudeCodePromptShapes）と同じものを使う。
//
// questionFooter は、問い（AskUserQuestion）の選択肢の下のフッターである。"to navigate" が無いと、Claude Code
// 自身のメニュー（/theme など）にも合う。
const questionFooter = /Enter to select .*to navigate .*Esc to cancel/u;
// answersReview は、いくつもの問いの最後の、答えを確かめるタブにある言葉である。
const answersReview = "Ready to submit your answers?";

// isClaudeCodeQuestionShown は、ターミナルの画面（1画面ぶんの文字）に、Claude Code の問いが出ているかを返す。
// 狭いペインではフッターが折り返すので、行をつないで見る。
export function isClaudeCodeQuestionShown(screenText: string): boolean {
  const joined = screenText.split("\n").map((row) => row.trim()).join(" ");
  return questionFooter.test(joined) || joined.includes(answersReview);
}
