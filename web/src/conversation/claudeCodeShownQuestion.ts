import type { ConversationQuestion } from "./conversationBlocks";

// Claude Code は、問い（AskUserQuestion）を出しているあいだ、その呼び出しを会話の記録に書かないことがある。返事の終わりが
// 呼び出しより60ミリ秒遅れて届くだけで、答えるまで書かない（2.1.358 で確認）。そのときは、ターミナルの画面と、
// Claude Code の報告の文から問いを読む。

// ruleRow は、問いの上に引かれる線である。
const ruleRow = /^─+$/u;
// singleQuestionHeading は、線のすぐ下の見出し（"Ask · 色"）である。問いがいくつもあるときは「Ask  色   大きさ   Submit」と
// 並び、1つを選んでも答え終わらないので、ここでは読まない。tmux は "·" を "_" と描くことがある。
const singleQuestionHeading = /^ask [·_] /iu;
// optionRow は、選択肢の1行目である。選んでいる行だけ、番号の前に ❯ が付く。
const optionRow = /^(?<lead> *(?:[❯_] +)?)(?<number>\d+)\. (?<label>\S.*)$/u;
// report は、答えを待っているときの報告の文である（"answer: どれにしますか？ (赤 · 青)"）。
const report = /^answer: (?<asked>.+)\)$/u;
const optionsStart = " (";
const optionSeparator = " · ";

// ShownOption は、画面の選択肢1つの行である。文の折り返しと、その下の説明は、同じ桁から始まるので見分けが付かない。
type ShownOption = string[];

// claudeCodeShownQuestion は、画面（1画面ぶんの文字）に出ている問いを返す。選択肢の文は報告の文 message から取り、画面の
// 選択肢がどれも同じ文で始まることを確かめる。残りの行は説明である。1つでも違えば null を返す。違う問いの選択肢を
// 押させないためである。画面に収まらずに省かれた選択肢があるときと、いくつも選べる問いも、これで読まない。
export function claudeCodeShownQuestion(screenText: string, message: string): ConversationQuestion | null {
  const shown = optionsOnScreen(screenText.split("\n"));
  const asked = report.exec(message)?.groups?.asked;
  if (shown === null || asked === undefined) return null;
  // 問いの文にも選択肢の文にも括弧が入ることがあるので、画面と合う所で分ける。
  for (let at = asked.indexOf(optionsStart); at !== -1; at = asked.indexOf(optionsStart, at + 1)) {
    const options = asked.slice(at + optionsStart.length).split(optionSeparator);
    if (options.length !== shown.length) continue;
    const descriptions = options.map((option, index) => descriptionBelow(shown[index]!, option));
    if (descriptions.every((description) => description !== null)) return { text: asked.slice(0, at), options, optionDescriptions: descriptions, multiSelect: false };
  }
  return null;
}

// descriptionBelow は、画面の選択肢が文 label で始まるなら、その下の説明を返す。違う選択肢なら null。折り返した所の空白は
// 画面から分からないので、空白を除いて比べる。
function descriptionBelow(option: ShownOption, label: string): string | null {
  const wanted = withoutSpaces(label);
  let read = "";
  for (const [index, row] of option.entries()) {
    read += withoutSpaces(row);
    if (read === wanted) return option.slice(index + 1).reduce(joinRows, "");
  }
  return null;
}

// optionsOnScreen は、1つだけの問いの選択肢を、画面の順に返す。最後の選択肢は、Claude Code がどの問いにも足す、自分で
// 書く欄（"Type something else"）なので除く。
function optionsOnScreen(rows: readonly string[]): ShownOption[] | null {
  const heading = rows.map((row, index) => singleQuestionHeading.test(row.trim()) && ruleRow.test((rows[index - 1] ?? "").trim())).lastIndexOf(true);
  if (heading === -1) return null;
  const options: ShownOption[] = [];
  let labelColumn = 0;
  for (const row of rows.slice(heading + 1)) {
    const groups = optionRow.exec(row)?.groups;
    if (groups !== undefined && Number(groups.number) === options.length + 1) {
      labelColumn = groups.lead!.length + groups.number!.length + 2;
      options.push([groups.label!]);
      continue;
    }
    const option = options.at(-1);
    if (option === undefined || row.trim() === "") continue;
    // フッターの案内と、省いた選択肢の数は、選択肢の文より左から始まる。
    if (row.slice(0, labelColumn).trim() !== "") break;
    option.push(row.trim());
  }
  return options.length < 2 ? null : options.slice(0, -1);
}

// joinRows は、折り返した行をつなぐ。英数字どうしのあいだだけ空白を入れる。
function joinRows(before: string, after: string): string {
  return /[\x21-\x7e]$/u.test(before) && /^[\x21-\x7e]/u.test(after) ? `${before} ${after}` : before + after;
}

function withoutSpaces(text: string): string {
  return text.replace(/\s/gu, "");
}
