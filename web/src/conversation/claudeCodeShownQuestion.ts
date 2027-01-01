import { claudeCodeQuestionRows, joinRows } from "./claudeCodeQuestionRows";
import type { ConversationQuestion } from "./conversationBlocks";

// Claude Code は、問い（AskUserQuestion）を出しているあいだ、その呼び出しを会話の記録に書かないことがある。返事の終わりが
// 呼び出しより60ミリ秒遅れて届くだけで、答えるまで書かない（2.1.358 で確認）。そのときは、ターミナルの画面と、
// Claude Code の報告の文から問いを読む。

// report は、答えを待っているときの報告の文である（"answer: どれにしますか？ (赤 · 青)"）。
const report = /^answer: (?<asked>.+)\)$/u;
const optionsStart = " (";
const optionSeparator = " · ";

// claudeCodeShownQuestion は、画面（1画面ぶんの文字）に出ている、1つだけの問いを返す。選択肢の文は報告の文 message から
// 取り、画面の選択肢がどれも同じ文で始まることを確かめる。残りの行は説明である。1つでも違えば null を返す。違う問いの
// 選択肢を押させないためである。問いがいくつもあるときは、報告の文が最初の問いしか言わないので読まない
// （claudeCodeQuestionPage が、画面に出ている問いを1つずつ読む）。
export function claudeCodeShownQuestion(screenText: string, message: string): ConversationQuestion | null {
  const shown = claudeCodeQuestionRows(screenText);
  const asked = report.exec(message)?.groups?.asked;
  if (shown === null || shown.omitsOptions || shown.tabs !== null || asked === undefined) return null;
  // 最後の選択肢は、Claude Code がどの問いにも足す、自分で書く欄である。
  const shownOptions = shown.options.slice(0, -1);
  // 問いの文にも選択肢の文にも括弧が入ることがあるので、画面と合う所で分ける。
  for (let at = asked.indexOf(optionsStart); at !== -1; at = asked.indexOf(optionsStart, at + 1)) {
    const options = asked.slice(at + optionsStart.length).split(optionSeparator);
    if (options.length !== shownOptions.length) continue;
    const descriptions = options.map((option, index) => descriptionBelow(shownOptions[index]!.rows, option));
    if (descriptions.every((description) => description !== null)) return { text: asked.slice(0, at), options, optionDescriptions: descriptions, multiSelect: shown.multiSelect };
  }
  return null;
}

// descriptionBelow は、画面の選択肢の行 rows が文 label で始まるなら、その下の説明を返す。違う選択肢なら null。折り返した
// 所の空白は画面から分からないので、空白を除いて比べる。
function descriptionBelow(rows: readonly string[], label: string): string | null {
  const wanted = withoutSpaces(label);
  let read = "";
  for (const [index, row] of rows.entries()) {
    read += withoutSpaces(row);
    if (read === wanted) return rows.slice(index + 1).reduce(joinRows, "");
  }
  return null;
}

function withoutSpaces(text: string): string {
  return text.replace(/\s/gu, "");
}
