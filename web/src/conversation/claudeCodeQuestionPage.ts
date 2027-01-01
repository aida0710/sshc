import { cellWidth } from "../terminal/unicodeWidths";
import { claudeCodeQuestionRows, joinRows, type QuestionOptionRows } from "./claudeCodeQuestionRows";

// submitAnswers は、最後のページの、答えを送る選択肢である。
const submitAnswers = "Submit answers";
// ownAnswer は、Claude Code がどの問いにも足す、自分で書く欄である。
const ownAnswer = "Type something";
// chosenMark は、1つだけ選ぶ問いに戻ったときに、選んである選択肢の後ろに付く印である。
const chosenMark = / ✔$/u;
// boxDrawing は、選択肢の横に見本を並べる問いの枠と、左右に分けたペインの境目である。行に隣の文字が混ざるので読まない。
const boxDrawing = /[│┃║┌┐└┘╭╮╰╯]/u;
// rightMargin は、Claude Code が文を折り返すときに、画面の右の端に空ける桁数である（2.1.358 で確認）。
const rightMargin = 1;

export type QuestionPageOption = { label: string; description: string; chosen: boolean };

// ClaudeCodeQuestionPage は、いくつもの問いのうち、いま画面に出ている1つか、答えを確かめる最後のページである。count は問いの
// 数、answered は、答えを選んだ問いがあるかである。
export type ClaudeCodeQuestionPage = { count: number; answered: boolean } & (
  | { kind: "question"; text: string; options: QuestionPageOption[]; multiSelect: boolean }
  // answers は、問いごとの「見出し:  答え」である。
  | { kind: "review"; answers: string[] }
);

// claudeCodeQuestionPage は、画面（1画面ぶんの文字）に出ている、いくつもの問いの1ページを返す。問いが1つだけのときと、読め
// ないときは null。columns は画面の桁数である。
//
// 報告の文は最初の問いしか言わないので、確かめる相手が無い。選んだ番号を送る直前に、画面が同じページのままかを、呼び手が
// 確かめる（useQuestionPage）。
export function claudeCodeQuestionPage(screenText: string, columns: number): ClaudeCodeQuestionPage | null {
  const shown = claudeCodeQuestionRows(screenText);
  if (shown === null || shown.omitsOptions || shown.tabs === null || shown.options.some(({ rows }) => rows.some((row) => boxDrawing.test(row)))) return null;
  const page = { count: shown.tabs.length, answered: shown.tabs.some((tab) => tab.endsWith("✔")) };
  const titles = shown.tabs.map((tab) => `${tab.replace(chosenMark, "")}:`);
  if (shown.options[0]?.rows[0] === submitAnswers) return { ...page, kind: "review", answers: answerLines(shown.question, titles) };
  if (shown.options.at(-1)?.rows[0]?.startsWith(ownAnswer) !== true) return null;
  return {
    ...page, kind: "question", text: shown.question.reduce(joinRows, ""), multiSelect: shown.multiSelect,
    options: shown.options.slice(0, -1).map((option) => pageOption(option, columns - rightMargin)),
  };
}

// answerLines は、折り返した答えを1つにつなぐ。問いの見出し titles のどれかで始まる行から、次の答えになる。
function answerLines(rows: readonly string[], titles: readonly string[]): string[] {
  const answers: string[] = [];
  for (const row of rows) {
    if (answers.length === 0 || titles.some((title) => row.startsWith(title))) answers.push(row);
    else answers.push(joinRows(answers.pop()!, row));
  }
  return answers;
}

// pageOption は、選択肢の文と説明を分ける。次の行の始まりの語が前の行に入るなら、そこからが説明である。入らなければ、
// 折り返した続きである。空白の無い日本語の文では、見分けを誤ることがある。どちらの文も出すので、選ぶ番号は変わらない。
function pageOption({ rows, column, checked }: QuestionOptionRows, usable: number): QuestionPageOption {
  let labelRows = 1;
  while (labelRows < rows.length && !fitsAfter(rows[labelRows - 1]!, rows[labelRows]!, usable - column)) labelRows += 1;
  const label = rows.slice(0, labelRows).reduce(joinRows, "");
  return { label: label.replace(chosenMark, ""), description: rows.slice(labelRows).reduce(joinRows, ""), chosen: checked ?? chosenMark.test(label) };
}

function fitsAfter(row: string, next: string, width: number): boolean {
  const firstWord = /^[\x21-\x7e]+/u.exec(next)?.[0];
  const start = firstWord === undefined ? [...next][0]! : ` ${firstWord}`;
  return textWidth(row) + textWidth(start) <= width;
}

function textWidth(text: string): number {
  return [...text].reduce((total, character) => total + cellWidth(character.codePointAt(0)!), 0);
}
