// 問いの見分け方は、sshc エンジンが画面から Claude Code の問いを読む見分け方（internal/terminal/claude_code_prompt.go）と
// 同じにする。

// chosenRow は、選んでいる行（選択肢か、選択肢の下の［Submit］）である。入力欄の行も同じ印で始まる。サーバーの
// ロケールが UTF-8 でないとき、tmux は "❯" と "·" を "_" と描く。
const chosenRow = /^[❯_] /u;
const ruleRow = /^─+$/u;
// questionHeading は、2.1.352 からの問い（AskUserQuestion）の、上の線のすぐ下の見出しである。問いが1つなら
// 「Ask · 色」、いくつもあれば「Ask  色   大きさ   Submit」と並ぶ。フッターの案内は、画面の幅と、選んでいる行で
// 変わるので、見出しで見分ける。
const questionHeading = /^ask( {2}| [·_] )/iu;
// questionFooter は、見出しが無い前のバージョンの問いの、フッターの案内である。"to navigate" が無いと、Claude Code
// 自身のメニュー（/theme など）にも合う。案内の順と大文字小文字は、バージョンで変わる。
const questionFooter = ["enter to select", "to navigate", "esc to cancel"];
const numberedOption = /[❯_] \d+\. /u;
// answersReview は、前のバージョンの、いくつもの問いの最後の、答えを確かめるタブの見出しである。
const answersReview = "Review your answers";

// isClaudeCodeQuestionShown は、ターミナルの画面（1画面ぶんの文字）に、Claude Code の問いが出ているかを返す。
export function isClaudeCodeQuestionShown(screenText: string): boolean {
  const rows = screenText.split("\n").map((row) => row.trim());
  return isUnderQuestionHeading(rows) || endsWithQuestionFooter(rows) || rows.includes(answersReview);
}

function isUnderQuestionHeading(rows: readonly string[]): boolean {
  const chosen = lastRowMatching(rows, chosenRow);
  const rule = lastRowMatching(rows.slice(0, Math.max(chosen, 0)), ruleRow);
  return rule >= 0 && questionHeading.test(rows[rule + 1] ?? "");
}

// endsWithQuestionFooter は、選んでいる選択肢の下にフッターがあるかを返す。狭いペインではフッターが折り返すので、
// 行をつないで見る。
function endsWithQuestionFooter(rows: readonly string[]): boolean {
  const chosen = lastRowMatching(rows, numberedOption);
  const below = rows.slice(chosen + 1).join(" ").toLowerCase();
  return chosen >= 0 && questionFooter.every((hint) => below.includes(hint));
}

// lastRowMatching は、pattern に合ういちばん下の行の番号を返す。無ければ -1。
function lastRowMatching(rows: readonly string[], pattern: RegExp): number {
  return rows.map((row) => pattern.test(row)).lastIndexOf(true);
}
