// ruleRow は、問いの上に引かれる線である。
const ruleRow = /^─+$/u;
// questionHeading は、線のすぐ下の見出しである。問いが1つなら「Ask · 色」、いくつもあれば「Ask  色 ✔   大きさ   Submit」と並ぶ。
// ✔ は、答えを選んだ問いに付く。tmux は "·" を "_" と描くことがある。
const questionHeading = /^ask(?<single> [·_] | {2,})(?<tabs>.*)$/iu;
const lastTab = /(?:^| )Submit$/u;
// headingRowLimit は、見出しが折り返す行の数の上限である。狭い画面でも、問いは4つまでなので、これより長くならない。
const headingRowLimit = 4;
// optionRow は、選択肢の1行目である。選んでいる行だけ、番号の前に ❯ が付く。
const optionRow = /^(?<lead> *(?:[❯_] +)?)(?<number>\d+)\. (?<label>\S.*)$/u;
// checkbox は、いくつも選べる問いの、選択肢の文の前の印である。
const checkbox = /^\[(?<mark>.)\] /u;
// omittedOptions は、低い画面で省かれた選択肢の数である（"+2 more options"）。
const omittedOptions = /^\+\d+ more options?$/u;
// questionGutter は、長い問いの左に引かれる線である。
const questionGutter = /^\s*│ ?/u;

// QuestionOptionRows は、画面の選択肢1つである。rows は、文と、その折り返しと、下の説明で、どれも同じ桁から始まるので
// 見分けが付かない。column は、その桁である。checked は、いくつも選べる問いで選んであるかで、1つだけ選ぶ問いでは null。
export type QuestionOptionRows = { rows: string[]; column: number; checked: boolean | null };

// QuestionRows は、画面に出ている問い（AskUserQuestion）を、行のまま分けたものである。tabs は、いくつもの問いの見出しで、
// 問いが1つなら null。options には、Claude Code がどの問いにも足す、自分で書く欄（"Type something else"）も入る。omitsOptions は、
// 低い画面に収まらない選択肢が省かれていて、options に無いことである。
export type QuestionRows = { tabs: string[] | null; question: string[]; options: QuestionOptionRows[]; omitsOptions: boolean; multiSelect: boolean };

// claudeCodeQuestionRows は、ターミナルの画面（1画面ぶんの文字）から問いを読む。問いが無ければ null。
export function claudeCodeQuestionRows(screenText: string): QuestionRows | null {
  const rows = screenText.split("\n").map((row) => row.trimEnd());
  const headingAt = rows.map((row, index) => questionHeading.test(row.trim()) && ruleRow.test((rows[index - 1] ?? "").trim())).lastIndexOf(true);
  const heading = questionHeading.exec((rows[headingAt] ?? "").trim())?.groups;
  if (heading === undefined) return null;
  let bodyAt = headingAt + 1;
  let tabs: string[] | null = null;
  if (heading.single!.trim() === "") {
    let titles = heading.tabs!;
    while (!lastTab.test(titles) && bodyAt - headingAt < headingRowLimit) {
      titles += `  ${(rows[bodyAt] ?? "").trim()}`;
      bodyAt += 1;
    }
    if (!lastTab.test(titles)) return null;
    tabs = titles.split(/ {2,}/u).slice(0, -1);
  }
  const { question, options } = splitBody(rows.slice(bodyAt));
  if (options.length === 0) return null;
  return { tabs, question, options, omitsOptions: rows.slice(headingAt).some((row) => omittedOptions.test(row.trim())), multiSelect: options[0]!.checked !== null };
}

function splitBody(rows: readonly string[]): { question: string[]; options: QuestionOptionRows[] } {
  const question: string[] = [];
  const options: QuestionOptionRows[] = [];
  for (const row of rows) {
    const groups = optionRow.exec(row)?.groups;
    const option = options.at(-1);
    if (groups !== undefined && Number(groups.number) === options.length + 1) {
      const mark = checkbox.exec(groups.label!);
      const column = groups.lead!.length + groups.number!.length + 2 + (mark?.[0].length ?? 0);
      options.push({ rows: [groups.label!.slice(mark?.[0].length ?? 0)], column, checked: mark === null ? null : mark.groups!.mark !== " " });
    } else if (row.trim() === "") {
      continue;
    } else if (option === undefined) {
      question.push(row.replace(questionGutter, "").trim());
    } else if (row.slice(0, option.column).trim() !== "") {
      // フッターの案内と、いくつも選べる問いの［Next］［Submit］は、選択肢の文より左から始まる。
      break;
    } else {
      option.rows.push(row.trim());
    }
  }
  return { question, options };
}

// joinRows は、折り返した行をつなぐ。英数字どうしのあいだだけ空白を入れる。
export function joinRows(before: string, after: string): string {
  return /[\x21-\x7e]$/u.test(before) && /^[\x21-\x7e]/u.test(after) ? `${before} ${after}` : before + after;
}
